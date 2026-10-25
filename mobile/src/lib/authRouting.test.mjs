import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function guard(path, initial) {
  let auth = initial;
  const refs = [];
  const effects = [];
  let segments = ["(protected)", "(tabs)", "feed"];
  let refIndex = 0;
  const module = { exports: {} };
  const requireLocal = (name) => name === "react" ? { useRef: (value) => refs[refIndex++] ??= { current: value }, useEffect: (effect) => effects.push(effect) }
    : name === "expo-router" ? { Redirect: "Redirect", Stack: "Stack", useSegments: () => segments }
      : name === "react/jsx-runtime" ? { jsx: (type, props) => ({ type, props }) }
        : { useAuth: () => auth };
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`)(requireLocal, module, module.exports);
  return { render: () => { refIndex = 0; return module.exports.default(); }, setAuth: (next) => { auth = next; },
    setSegments: (next) => { segments = next; }, flushEffects: () => effects.splice(0).forEach((effect) => effect()) };
}
const pendingInvite = { code: "ABCDE12345", receivedAt: 123, expiresAt: Date.now() + 60_000 };

test("auth guard waits for cold link resolution before selecting the authenticated destination", () => {
  const s = guard("../../app/(auth)/_layout.tsx", { status: "authenticated", invitationReady: false, pendingInvite });
  assert.equal(s.render(), null);
  s.setAuth({ status: "authenticated", invitationReady: true, pendingInvite });
  assert.equal(s.render().props.href, "/(protected)/pairing");
});
test("an interrupted repeated render cannot consume an invitation before navigation commits", () => {
  const s = guard("../../app/(protected)/_layout.tsx", { status: "authenticated", invitationReady: true, pendingInvite });
  assert.equal(s.render().props.href, "/(protected)/pairing");
  assert.equal(s.render().props.href, "/(protected)/pairing");
});
test("protected guard sends a fresh invitation to pairing only once and preserves recovery priority", () => {
  const s = guard("../../app/(protected)/_layout.tsx", { status: "authenticated", invitationReady: true, pendingInvite });
  assert.equal(s.render().props.href, "/(protected)/pairing");
  s.setSegments(["(protected)", "pairing"]); s.render(); s.flushEffects();
  s.setSegments(["(protected)", "(tabs)", "feed"]);
  assert.equal(s.render().type, "Stack");
  s.setAuth({ status: "recovering", invitationReady: true, pendingInvite });
  assert.equal(s.render().props.href, "/(auth)/reset-password");
});
test("root entry preserves a recovery route before considering an invitation", () => {
  const s = guard("../../app/index.tsx", { status: "recovering", isAuthenticated: false, isBooting: false, invitationReady: true, pendingInvite });
  assert.equal(s.render().props.href, "/(auth)/reset-password");
});
