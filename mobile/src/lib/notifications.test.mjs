import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function setup({ enabled = true, permission = "granted", tokenFails = false } = {}) {
  let requests = 0;
  let registrations = 0;
  const native = {
    setNotificationHandler() {},
    getPermissionsAsync: async () => ({ status: permission, canAskAgain: permission !== "denied" }),
    requestPermissionsAsync: async () => { requests++; return { status: "granted" }; },
    setNotificationChannelAsync: async () => {}, AndroidImportance: { HIGH: 4 },
    getExpoPushTokenAsync: async () => { if (tokenFails) throw new Error("offline"); return { data: "test-token" }; },
  };
  const requireLocal = (name) => name === "expo-constants" ? { default: { executionEnvironment: "standalone" } }
    : name === "react-native" ? { Platform: { OS: "android" } }
      : name === "expo-notifications" ? native : { api: { registerDevice: async () => { registrations++; } } };
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL("./notifications.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports,process,__DEV__){${code}\n})`)(requireLocal, module, module.exports,
    { env: { EXPO_PUBLIC_PUSH_NOTIFICATIONS_ENABLED: String(enabled) } }, false);
  return { exports: module.exports, requests: () => requests, registrations: () => registrations };
}

test("startup reuses granted push permission without prompting", async () => {
  const s = setup();
  assert.equal(typeof s.exports.registerIfAlreadyGranted, "function");
  assert.equal(await s.exports.registerIfAlreadyGranted(), "test-token");
  assert.equal(s.requests(), 0);
  assert.equal(s.registrations(), 1);
});
test("startup with denied permission never opens an OS prompt", async () => {
  const s = setup({ permission: "denied" });
  assert.equal(typeof s.exports.registerIfAlreadyGranted, "function");
  assert.equal(await s.exports.registerIfAlreadyGranted(), null);
  assert.equal(s.requests(), 0);
  assert.equal(s.registrations(), 0);
});
test("the preview build reports push disabled without requesting permission", async () => {
  const s = setup({ enabled: false });
  assert.equal(typeof s.exports.getNotificationPermissionState, "function");
  assert.deepEqual(await s.exports.getNotificationPermissionState(), { status: "build-disabled", canAskAgain: false });
  assert.equal(s.requests(), 0);
});
test("account recovery distinguishes missing permission from token service failure", async () => {
  const denied = setup({ permission: "denied" });
  assert.equal(typeof denied.exports.getClaimPushToken, "function");
  assert.deepEqual(await denied.exports.getClaimPushToken(), { status: "permission-required" });
  const offline = setup({ tokenFails: true });
  assert.deepEqual(await offline.exports.getClaimPushToken(), { status: "unavailable" });
});
test("explicit claim permission asks once without registering an unauthenticated device", async () => {
  const s = setup({ permission: "denied" });
  assert.deepEqual(await s.exports.getClaimPushToken(true), { status: "ready", token: "test-token" });
  assert.equal(s.requests(), 1);
  assert.equal(s.registrations(), 0);
});
