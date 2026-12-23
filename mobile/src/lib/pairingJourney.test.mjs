import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

class ApiError extends Error {
  constructor(status, detail) { super(detail); this.status = status; this.detail = detail; }
}

function setup({ pending = null, recover = () => {}, resend = async () => ({ message: "Doğrulama e-postası gönderildi." }) } = {}) {
  const states = [], refs = [], effects = [], cleanups = [];
  let si = 0, ri = 0;
  const calls = { redeem: [], copy: [], share: [], recover: [], resend: 0, refetch: 0 };
  const pendingState = { invitation: pending, notice: null };
  const refetch = async () => { calls.refetch++; return { data: null }; };
  const hooks = {
    useCoupleQuery: () => ({ data: null, isLoading: false, isFetching: false, refetch }),
    useCreateInvite: () => ({ mutate: (_payload, options) => options.onSuccess({ code: "ABCDE12345", expires_at: new Date(Date.now() + 60_000).toISOString() }) }),
    useRedeemInvite: () => ({ mutate: (code) => calls.redeem.push(code) }),
    useRecoverInvite: () => ({ mutate: (email, options) => { calls.recover.push(email); recover(options); } }),
    useResendVerification: () => ({ mutateAsync: () => { calls.resend++; return resend(); } }),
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
    if (name.endsWith("/api/client")) return { ApiError };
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
test("the pairing screen hands restore requests to the shared card", () => {
  const s = setup();
  try {
    let found = false;
    const visit = (node) => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || typeof node !== "object") return;
      if (node.type === "RestoreConnectionCard") found = true;
      visit(node.props?.children);
    };
    visit(s.render());
    assert.equal(found, true);
  } finally { s.cleanup(); }
});

const VERIFY_FIRST = "Davetini e-postayla bulmak için önce e-posta adresini doğrula.";
const label = (value) => (props) => props.label === value;
const message = (value) => (props) => props.message === value;
function openRecovery(s) {
  s.find(s.render(), label("Kodumu Unuttum")).onPress();
  s.find(s.render(), (props) => props.placeholder === "E-posta adresin").onChangeText("me@example.test");
  s.find(s.render(), label("Kodumu Bul")).onPress();
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("an unverified address explains itself and can request one verification e-mail", async () => {
  let finish;
  const s = setup({ recover: ({ onError }) => onError(new ApiError(403, VERIFY_FIRST)), resend: () => new Promise((resolve) => { finish = resolve; }) });
  try {
    openRecovery(s);
    assert.ok(s.find(s.render(), message(VERIFY_FIRST)));
    const button = s.find(s.render(), label("Doğrulama e-postası gönder"));
    button.onPress(); button.onPress();
    assert.equal(s.calls.resend, 1);
    finish({ message: "Doğrulama e-postası gönderildi." }); await settle();
    const tree = s.render();
    assert.ok(s.find(tree, (props) => /Doğrulama e-postası gönderildi\..*tekrar dokun/.test(props.children)));
    assert.equal(s.find(tree, message(VERIFY_FIRST)), null);
    assert.equal(s.find(tree, label("Doğrulama e-postası gönder")), null);
    assert.equal(s.find(tree, (props) => props.placeholder === "E-posta adresin").value, "me@example.test");
  } finally { s.cleanup(); }
});

test("a rate-limited verification e-mail keeps the button and shows the server text", async () => {
  const detail = "Çok fazla istek gönderildi. Lütfen biraz bekleyin.";
  const s = setup({ recover: ({ onError }) => onError(new ApiError(403, VERIFY_FIRST)), resend: async () => { throw new ApiError(429, detail); } });
  try {
    openRecovery(s);
    s.find(s.render(), label("Doğrulama e-postası gönder")).onPress(); await settle();
    assert.ok(s.find(s.render(), message(detail)));
    assert.ok(s.find(s.render(), label("Doğrulama e-postası gönder")));
  } finally { s.cleanup(); }
});

for (const [status, detail] of [[403, "Yalnız kendi adresine gelen daveti bulabilirsin."], [404, "Aktif davet bulunamadı."]]) {
  test(`a ${status} unrelated to verification offers no verification e-mail`, () => {
    const s = setup({ recover: ({ onError }) => onError(new ApiError(status, detail)) });
    try {
      openRecovery(s);
      assert.ok(s.find(s.render(), message(detail)));
      assert.equal(s.find(s.render(), label("Doğrulama e-postası gönder")), null);
    } finally { s.cleanup(); }
  });
}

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
