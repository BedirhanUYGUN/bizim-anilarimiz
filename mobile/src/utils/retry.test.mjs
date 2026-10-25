import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const module = { exports: {} };
const source = ts.transpileModule(readFileSync(new URL("./retry.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInThisContext(`(function(module,exports){${source}\n})`)(module, module.exports);

test("a missing GPS fix has a bounded wait and a late rejection cannot escape", async () => {
  assert.equal(typeof module.exports.withDeadline, "function");
  let rejectPosition;
  const position = new Promise((_resolve, reject) => { rejectPosition = reject; });
  await assert.rejects(module.exports.withDeadline(() => position, 5, "Konum zaman aşımına uğradı."), /Konum zaman aşımına uğradı/);
  rejectPosition(new Error("late native GPS rejection"));
  await new Promise((resolve) => setImmediate(resolve));
});

test("a quick position and a synchronous native failure keep their original result", async () => {
  assert.equal(typeof module.exports.withDeadline, "function");
  const position = { latitude: 41, longitude: 29 };
  assert.equal(await module.exports.withDeadline(async () => position, 100, "timeout"), position);
  await assert.rejects(module.exports.withDeadline(() => { throw new Error("native failure"); }, 100, "timeout"), /native failure/);
});
