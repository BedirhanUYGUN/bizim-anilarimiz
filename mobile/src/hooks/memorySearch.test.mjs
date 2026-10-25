import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(path, requireLocal = () => ({})) {
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`)(requireLocal, module, module.exports);
  return module.exports;
}

test("filtered archive queries use their own cache, preserve root invalidation and pass filters to every page", async () => {
  const keys = load("../lib/queryKeys.ts");
  const { qk } = keys;
  let options;
  const calls = [];
  const hook = load("./useMemories.ts", (specifier) => {
    if (specifier.endsWith("queryKeys")) return keys;
    if (specifier.endsWith("AuthContext")) return { useAuth: () => ({ status: "authenticated" }) };
    if (specifier.endsWith("api/client")) return { api: { listMemoriesPaged: async (...args) => { calls.push(args); return []; } } };
    if (specifier === "@tanstack/react-query") return { useInfiniteQuery: (value) => { options = value; return { data: undefined }; } };
    return {};
  });
  hook.useMemoriesQuery({ q: "  İstanbul  ", media_type: "photo" });
  assert.deepEqual(options.queryKey, ["memories", { q: "İstanbul", media_type: "photo" }]);
  assert.deepEqual(qk.memories(), ["memories"]);
  await options.queryFn({ pageParam: 40 });
  assert.deepEqual(calls, [[20, 40, { q: "İstanbul", media_type: "photo" }]]);
  assert.equal(options.getNextPageParam(Array(20).fill({}), [Array(20).fill({}), Array(20).fill({})]), 40);
  assert.equal(options.getNextPageParam([], [Array(20).fill({}), []]), undefined);
});

test("empty archive filters reuse the unfiltered cache without sharing detail/map cache", () => {
  const { qk } = load("../lib/queryKeys.ts");
  assert.equal(typeof qk.memoriesList, "function");
  assert.deepEqual(qk.memoriesList({ q: "  " }), qk.memories());
  assert.notDeepEqual(qk.memoriesList({ q: "old" }), qk.memoryDetail("old"));
  assert.notDeepEqual(qk.memoriesList({ media_type: "video" }), qk.memoriesMap());
});
