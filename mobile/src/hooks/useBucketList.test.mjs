import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("./useBucketList.ts", import.meta.url), "utf8");

test("proof memory picker uses paged memory loading instead of the default first page", () => {
  assert.match(source, /api\.listMemoriesPaged/);
  assert.doesNotMatch(source, /queryFn:\s*\(\)\s*=>\s*api\.listMemories\(\)/);
});
