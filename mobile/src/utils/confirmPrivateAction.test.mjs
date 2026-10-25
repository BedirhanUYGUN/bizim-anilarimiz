import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load() {
  const source = readFileSync(new URL("./confirmPrivateAction.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInThisContext(`(function(module,exports){${code}})`)(module, module.exports);
  return module.exports.confirmPrivateAction;
}

test("destructive action requires confirmation and unchanged private scope", async () => {
  const run = load();
  let scope = 1;
  let deleted = 0;
  assert.equal(await run(async () => false, () => scope, () => deleted++), false);
  assert.equal(deleted, 0);
  assert.equal(await run(async () => { scope++; return true; }, () => scope, () => deleted++), false);
  assert.equal(deleted, 0);
  assert.equal(await run(async () => true, () => scope, () => deleted++), true);
  assert.equal(deleted, 1);
});
