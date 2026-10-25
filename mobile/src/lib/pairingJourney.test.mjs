import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function setup({ pending = null, restore = false, confirm = false } = {}) {
  const states = [], refs = [], effects = [], cleanups = [];
  let si = 0, ri = 0;
  const calls = { redeem: [], restore: 0, copy: [], share: [], confirmations: [], refetch: 0 };
  const pendingState = { invitation: pending, notice: null };
  const refetch = async () => { calls.refetch++; return { data: null }; };
  const hooks = {
    useCoupleQuery: () => ({ data: null, isLoading: false, isFetching: false, refetch }),
    useRestorableCouple: () => ({ data: restore ? { restorable: true, partner: { full_name: "Partner" } } : null }),
    useCreateInvite: () => ({ mutate: (_payload, options) => options.onSuccess({ code: "ABCDE12345", expires_at: new Date(Date.now() + 60_000).toISOString() }) }),
    useRedeemInvite: () => ({ mutate: (code) => calls.redeem.push(code) }),
    useRecoverInvite: () => ({ mutate() {} }),
    useRestoreCouple: () => ({ mutate: () => { calls.restore++; } }),
  };
  function pure(path) {
    const module = { exports: {} };
    const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInThisContext(`(function(module,exports){${code}\n})`)(module, module.exports);
    return module.exports;
  }
  const requireLocal = (name) => {
    if (name === "react") return {
      useState: (value) => { const i = si++; if (!(i in states)) states[i] = typeof value === "function" ? value() : value; return [states[i], (next) => { states[i] = typeof next === "function" ? next(states[i]) : next; }]; },
      useRef: (value) => refs[ri++] ??= { current: value },
      useEffect: (effect) => effects.push(effect),
      useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
    };
    if (name === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: "Fragment" };
    if (name.endsWith("/useCouple")) return hooks;
    if (name.endsWith("/AuthContext")) return { useAuth: () => ({ signOut: async () => {} }) };
    if (name.endsWith("/ThemeContext")) return { useThemedStyles: () => ({}), useTheme: () => ({ colors: {} }) };
    if (name.endsWith("/useToast")) return { useToast: () => ({ show() {} }) };
    if (name.endsWith("/DialogProvider")) return { useDialog: () => ({ confirm: async (options) => { calls.confirmations.push(options); return confirm; } }) };
    if (name.endsWith("/validation")) return { isValidEmail: (value) => value.includes("@") };
    if (name.endsWith("/extractDetail")) return { extractDetail: (error) => error?.detail ?? null };
    if (name.endsWith("/invitationLinks")) return pure("./invitationLinks.ts");
    if (name.endsWith("/pendingInvitation")) return { pendingInvitation: { getSnapshot: () => pendingState, subscribe: () => () => {}, hydrate: async () => {}, clear: async () => { pendingState.invitation = null; } } };
    if (name === "expo-clipboard") return { setStringAsync: async (value) => { calls.copy.push(value); } };
    if (name === "expo-router") return { router: { replace() {} } };
    if (name === "react-native") return { StyleSheet: { create: (value) => value }, Text: "Text", View: "View", Switch: "Switch", Share: { share: async (value) => calls.share.push(value) }, AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) } };
    if (name.endsWith("/theme")) return { spacing: {} };
    return new Proxy({}, { get: (_object, key) => String(key) });
  };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL("../../app/(protected)/pairing.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`)(requireLocal, module, module.exports);
  function render() { si = ri = 0; return module.exports.default(); }
  function find(tree, predicate) {
    if (!tree || typeof tree !== "object") return null;
    if (predicate(tree.props ?? {})) return tree.props;
    for (const child of [tree.props?.children].flat(Infinity)) { const found = find(child, predicate); if (found) return found; }
    return null;
  }
  return { calls, render, find, flushEffects: () => { for (const effect of effects.splice(0)) { const cleanup = effect(); if (typeof cleanup === "function") cleanups.push(cleanup); } }, cleanup: () => cleanups.forEach((fn) => fn()) };
}

test("received invitation prefills a code without automatically accepting it", () => {
  const s = setup({ pending: { code: "ABCDE12345", expiresAt: Date.now() + 60_000, receivedAt: Date.now() } });
  try {
    s.render(); s.flushEffects();
    const field = s.find(s.render(), (props) => props.placeholder === "ABCDE12345");
    assert.equal(field.value, "ABCDE12345");
    assert.deepEqual(s.calls.redeem, []);
    s.find(s.render(), (props) => props.label === "Kodu Kullan").onPress();
    assert.deepEqual(s.calls.redeem, ["ABCDE12345"]);
  } finally { s.cleanup(); }
});
test("canceling the sharing disclosure never restores a relationship", async () => {
  const s = setup({ restore: true, confirm: false });
  try {
    await s.find(s.render(), (props) => props.label === "Geri Yükle").onPress();
    assert.equal(s.calls.restore, 0);
    assert.equal(s.calls.confirmations.length, 1);
    assert.match(s.calls.confirmations[0].description, /solo|ayrılık|arşiv/i);
  } finally { s.cleanup(); }
});
test("accepting the sharing disclosure restores once", async () => {
  const s = setup({ restore: true, confirm: true });
  try {
    await s.find(s.render(), (props) => props.label === "Geri Yükle").onPress();
    assert.equal(s.calls.restore, 1);
    assert.equal(s.calls.confirmations.length, 1);
  } finally { s.cleanup(); }
});
test("the generated code can be copied and shared without the recipient email", async () => {
  const s = setup();
  try {
    s.find(s.render(), (props) => props.placeholder === "Partnerinin e-postası").onChangeText("recipient@example.test");
    s.find(s.render(), (props) => props.label === "Davet Kodu Üret").onPress();
    const copy = s.find(s.render(), (props) => props.label === "Kodu Kopyala");
    assert.ok(copy, "generated invitations need an actual copy action");
    await copy.onPress();
    await s.find(s.render(), (props) => props.label === "Daveti Paylaş").onPress();
    assert.deepEqual(s.calls.copy, ["ABCDE12345"]);
    assert.match(s.calls.share[0].message, /https:\/\/bizimanilarimiz\.example\.com\/invite\.html#code=ABCDE12345/);
    assert.doesNotMatch(s.calls.share[0].message, /recipient@example/);
  } finally { s.cleanup(); }
});
