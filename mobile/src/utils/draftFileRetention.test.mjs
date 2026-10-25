import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
const module = { exports: {} };
vm.runInThisContext(`(function(module,exports){${ts.transpileModule(readFileSync(new URL("./draftFileRetention.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText}})`)(module,module.exports);
test("startup expires orphaned draft files; a real private boundary clears only owned filenames", async () => {
  const removed = []; const now = 10 * 86400000;
  const files = { names: async () => ["old.image", "new.mp4", "../outside.jpg", "unrelated.txt", "folder"], modifiedAt: async (name) => name === "old.image" ? 0 : now, remove: async (name) => removed.push(name) };
  await module.exports.pruneDraftFiles(files,false,now); assert.deepEqual(removed,["old.image"]);
  removed.length = 0; await module.exports.pruneDraftFiles(files,true,now); assert.deepEqual(removed,["old.image","new.mp4"]);
});
test("old source timestamps cannot expire a file still referenced by a valid draft journal", async () => {
  const removed = [];
  const files = { names: async () => ["active.image","orphan.image"], modifiedAt: async () => 0, remove: async (name) => removed.push(name) };
  await module.exports.pruneDraftFiles(files,false,10*86400000,new Set(["active.image"]));
  assert.deepEqual(removed,["orphan.image"]);
});
