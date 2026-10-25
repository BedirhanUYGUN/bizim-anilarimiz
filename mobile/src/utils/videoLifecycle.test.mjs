import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
const module = { exports: {} };
const source = readFileSync(new URL("./videoLifecycle.ts", import.meta.url), "utf8");
vm.runInThisContext(`(function(module,exports){${ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText}})`)(module, module.exports);
test("background and screen removal stop video, foreground never autoplays it", () => {
  let listener; let pauses = 0; let removed = 0;
  const cleanup = module.exports.bindVideoLifecycle({ pause: () => pauses++ }, (cb) => { listener = cb; return { remove: () => removed++ }; });
  assert.equal(typeof listener, "function");
  listener("active"); assert.equal(pauses, 0);
  listener("inactive"); listener("background"); assert.equal(pauses, 2);
  cleanup(); assert.equal(pauses, 3); assert.equal(removed, 1);
});
test("cleanup tolerates Expo releasing the native player before later hook cleanups", () => {
  let removed = false;
  const cleanup = module.exports.bindVideoLifecycle({ pause: () => { throw new Error("already released"); } }, () => ({ remove: () => { removed = true; } }));
  assert.doesNotThrow(cleanup); assert.equal(removed, true);
});
