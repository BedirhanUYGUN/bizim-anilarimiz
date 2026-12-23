import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function screen(path, auth, mocks = {}) {
  const state = [];
  const refs = [];
  let stateIndex = 0;
  let refIndex = 0;
  const requireLocal = (name) => {
    const mock = Object.keys(mocks).find((suffix) => name.endsWith(suffix));
    if (mock) return mocks[mock];
    if (name === "react") return {
      useEffect() {}, useMemo: () => ({}),
      useState: (initial) => { const i = stateIndex++; if (!(i in state)) state[i] = initial; return [state[i], (next) => { state[i] = next; }]; },
      useRef: (initial) => refs[refIndex++] ??= { current: initial },
    };
    if (name === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: "Fragment" };
    if (name.endsWith("/AuthContext")) return { useAuth: () => auth };
    if (name.endsWith("/validation")) return { isValidEmail: (value) => value.includes("@"), isValidPassword: (value) => value.length >= 8 };
    if (name.endsWith("/passwordPolicy")) return { newPasswordError: (value) => value.length >= 8 ? null : "too short", PASSWORD_HINT: "hint" };
    if (name.endsWith("/theme")) return { spacing: {} };
    if (name.endsWith("/ThemeContext")) return { useThemedStyles: () => ({}) };
    if (name.endsWith("/safeBack")) return { safeBack() {} };
    if (name === "expo-router") return { Redirect: "Redirect", router: { replace() {} } };
    return new Proxy({}, { get: (_target, key) => key === "StyleSheet" ? { create: (value) => value } : String(key) });
  };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`)(requireLocal, module, module.exports);
  function render() { stateIndex = refIndex = 0; return module.exports.default(); }
  function find(tree, predicate) {
    if (!tree || typeof tree !== "object") return null;
    if (predicate(tree.props ?? {})) return tree.props;
    for (const child of [tree.props?.children].flat(Infinity)) { const found = find(child, predicate); if (found) return found; }
    return null;
  }
  return { render, find };
}
const deferred = () => { let resolve; const promise = new Promise((finish) => { resolve = finish; }); return { promise, resolve }; };

test("forgot password rapid taps send only one pending reset email request", async () => {
  const request = deferred();
  let calls = 0;
  const s = screen("../../app/(auth)/forgot-password.tsx", { isBooting: false, requestPasswordReset: () => { calls++; return request.promise; } });
  s.find(s.render(), (props) => props.accessibilityLabel === "E-posta").onChangeText("a@example.test");
  const button = s.find(s.render(), (props) => props.accessibilityLabel === "Sıfırlama bağlantısı gönder");
  const first = button.onPress();
  const second = button.onPress();
  assert.equal(calls, 1);
  assert.equal(s.find(s.render(), (props) => props.accessibilityLabel === "Sıfırlama bağlantısı gönder").disabled, true);
  request.resolve(); await Promise.all([first, second]);
});
test("native password reset rapid taps consume the token only once", async () => {
  const request = deferred();
  let calls = 0;
  const s = screen("../../app/(auth)/reset-password.tsx", { status: "recovering", recoveryToken: "reset", completePasswordReset: () => { calls++; return request.promise; } });
  s.find(s.render(), (props) => props.accessibilityLabel === "Yeni şifre").onChangeText("password");
  s.find(s.render(), (props) => props.accessibilityLabel === "Yeni şifre tekrar").onChangeText("password");
  const button = s.find(s.render(), (props) => props.accessibilityLabel === "Şifreyi güncelle");
  const first = button.onPress(); const second = button.onPress();
  assert.equal(calls, 1);
  assert.equal(s.find(s.render(), (props) => props.accessibilityLabel === "Şifreyi güncelle").disabled, true);
  request.resolve(); await Promise.all([first, second]);
});
test("a successful cold password reset reaches login while preserving a pending invitation", async () => {
  const pendingInvite = { code: "ABCDE12345" };
  const auth = { status: "recovering", recoveryToken: "reset", pendingInvite,
    completePasswordReset: async () => { auth.status = "unauthenticated"; auth.recoveryToken = null; } };
  const s = screen("../../app/(auth)/reset-password.tsx", auth);
  s.find(s.render(), (props) => props.accessibilityLabel === "Yeni şifre").onChangeText("password");
  s.find(s.render(), (props) => props.accessibilityLabel === "Yeni şifre tekrar").onChangeText("password");
  await s.find(s.render(), (props) => props.accessibilityLabel === "Şifreyi güncelle").onPress();
  assert.ok(s.find(s.render(), (props) => props.href === "/(auth)/auth"), "a cold reset has no back stack; login must be reachable");
  assert.equal(auth.pendingInvite, pendingInvite);
});
test("a rejected reset keeps its recovery form and error instead of navigating to login", async () => {
  const auth = { status: "recovering", recoveryToken: "reset", completePasswordReset: async () => { throw new Error("Bağlantının süresi dolmuş."); } };
  const s = screen("../../app/(auth)/reset-password.tsx", auth);
  s.find(s.render(), (props) => props.accessibilityLabel === "Yeni şifre").onChangeText("password");
  s.find(s.render(), (props) => props.accessibilityLabel === "Yeni şifre tekrar").onChangeText("password");
  await s.find(s.render(), (props) => props.accessibilityLabel === "Şifreyi güncelle").onPress();
  assert.equal(s.find(s.render(), (props) => props.href === "/(auth)/auth"), null);
  assert.ok(s.find(s.render(), (props) => props.children === "Bağlantının süresi dolmuş."));
  assert.equal(auth.recoveryToken, "reset");
});
test("a wrong current password keeps the profile password sheet open with the server's text", async () => {
  const toasts = [];
  const answers = [async () => { throw new Error("Mevcut şifre hatalı."); }, async () => {}];
  const sent = [];
  const query = () => ({ data: null, isLoading: false, isError: false, refetch() {} });
  const s = screen("../../app/(protected)/profile.tsx", {
    signOut() {}, changePassword: (...args) => { sent.push(args); return answers.shift()(); },
  }, {
    "/useToast": { useToast: () => ({ show: (value) => toasts.push(value) }) },
    "/DialogProvider": { useDialog: () => ({}) },
    "/ThemeContext": { useTheme: () => ({ colors: {}, mode: "light", setMode() {} }) },
    "react-native": { useWindowDimensions: () => ({ height: 800 }), StyleSheet: { create: (value) => value } },
    "/useProfile": { useMeQuery: query, useUpdateProfile: () => ({}), useUpdateCouple: () => ({}) },
    "/useSpecialDates": { useSpecialDatesQuery: query },
    "/useCouple": { useCoupleQuery: query },
  });
  const sheet = () => s.find(s.render(), (props) => props.title === "Şifreyi Değiştir");
  const field = (placeholder) => s.find({ props: sheet() }, (props) => props.placeholder === placeholder);
  const pressable = (tree, label) => s.find(tree, (props) => props.onPress
    && [props.children].flat(Infinity).some((child) => child?.props?.children === label));
  pressable(s.render(), "Şifreyi Değiştir").onPress();
  field("Şu anki şifren").onChangeText("wrong-password");
  field("En az 8 karakter").onChangeText("new-password");
  field("Tekrar gir").onChangeText("new-password");
  await pressable({ props: sheet() }, "Kaydet").onPress();
  assert.deepEqual(sent, [["wrong-password", "new-password"]]);
  assert.equal(sheet().isOpen, true);
  assert.ok(s.find({ props: sheet() }, (props) => props.children === "Mevcut şifre hatalı."));
  assert.equal(field("En az 8 karakter").value, "new-password", "only the wrong field needs retyping");
  assert.deepEqual(toasts, []);
  await pressable({ props: sheet() }, "Kaydet").onPress();
  assert.equal(sheet().isOpen, false, "the sheet closes once the change succeeds");
  assert.equal(toasts.length, 1);
});
