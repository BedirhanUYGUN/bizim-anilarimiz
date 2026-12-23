import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("./useBucketList.ts", import.meta.url), "utf8");

test("proof memory picker uses paged memory loading instead of the default first page", () => {
  assert.match(source, /api\.listMemoriesPaged/);
  assert.doesNotMatch(source, /queryFn:\s*\(\)\s*=>\s*api\.listMemories\(\)/);
});

test("an archived memory is never offered as proof, even across pages", async () => {
  const memory = (id, extra = {}) => ({ id, media: [{ media_type: "photo" }], ...extra });
  const pages = [
    [memory("shared"), memory("old", { archived: true }), ...Array.from({ length: 98 }, (_, i) => memory(`note-${i}`, { media: [] }))],
    [memory("current", { archived: false }), memory("older", { archived: true })],
  ];
  const module = { exports: {} };
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}\n})`)((name) => {
    if (name === "@tanstack/react-query") return { useQuery: (options) => options };
    if (name.endsWith("/AuthContext")) return { useAuth: () => ({ status: "authenticated" }) };
    if (name.endsWith("/queryKeys")) return { qk: { memoriesProofEligible: () => [] } };
    if (name.endsWith("/api/client")) return { api: { listMemoriesPaged: async (_limit, offset) => pages[offset / 100] } };
    return {};
  }, module, module.exports);
  const proof = await module.exports.useProofMemoriesQuery(true).queryFn();
  assert.deepEqual(proof.map((item) => item.id), ["shared", "current"]);
});
