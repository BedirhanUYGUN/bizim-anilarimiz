import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
const source = readFileSync(new URL("./memoryDraftStore.ts", import.meta.url), "utf8");
const module = { exports: {} };
vm.runInThisContext(`(function(module,exports){${ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText}})`)(module, module.exports);
const { createMemoryDraftStore } = module.exports;
function setup() {
  const disk = new Map(); const files = new Set(); const removed = [];
  const deps = { storage: { getItem: async (k) => disk.get(k) ?? null, setItem: async (k,v) => disk.set(k,v), removeItem: async (k) => disk.delete(k) },
    files: { retain: async (a) => { const uri = `private/${a.id}`; files.add(uri); return { ...a, uri }; }, remove: async (u) => { removed.push(u); files.delete(u); }, exists: async (u) => files.has(u) }, now: () => 1000000000 };
  return { deps, disk, files, removed, store: createMemoryDraftStore(deps) };
}
const value = { metadata: { text: "Özel not", happened_at: "2026-10-25T12:00:00Z" }, assets: [{ id: "a", uri: "private/a", type: "photo", mimeType: "image/jpeg", fileName: "a.jpg" }], submission: null };
test("initial auth hydration preserves same-owner draft across process restart; logout deletes exact private files", async () => {
  const s = setup(); s.store.setScope("a:solo"); await s.store.save("create", "a:solo", value);
  const restarted = createMemoryDraftStore(s.deps);
  restarted.invalidateScope(); restarted.setScope("a:solo");
  assert.equal((await restarted.load("create", "a:solo")).metadata.text, "Özel not");
  restarted.invalidateScope(); await restarted.idle();
  assert.equal(s.disk.size, 0); assert.deepEqual(s.removed, ["private/a"]);
});
test("another account or couple never hydrates the old draft", async () => {
  const s = setup(); s.store.setScope("a:solo"); await s.store.save("create", "a:solo", value);
  const restarted = createMemoryDraftStore(s.deps); restarted.setScope("b:couple");
  assert.equal(await restarted.load("create", "b:couple"), null);
  assert.equal(s.disk.size, 0);
});
test("late metadata write crossing logout cannot remain on disk", async () => {
  const s = setup(); let finish;
  s.deps.storage.setItem = (k,v) => new Promise((resolve) => { finish = () => { s.disk.set(k,v); resolve(); }; });
  s.store.setScope("a:solo"); const work = s.store.save("create", "a:solo", value);
  await new Promise(setImmediate); s.store.invalidateScope(); finish();
  await assert.rejects(work, /değişti/); await s.store.idle(); assert.equal(s.disk.size, 0);
});
test("interrupted encrypted metadata replacement falls back to the previous acknowledged checkpoint", async () => {
  const s = setup(); s.store.setScope("a:solo");
  await s.store.save("create", "a:solo", value);
  await s.store.save("create", "a:solo", { ...value, metadata: { ...value.metadata, text: "latest" } });
  const lastKey = [...s.disk.keys()].at(-1); s.disk.set(lastKey, "corrupt/interrupted ciphertext");
  const restarted = createMemoryDraftStore(s.deps); restarted.setScope("a:solo");
  assert.equal((await restarted.load("create", "a:solo"))?.metadata.text, "Özel not");
});
test("visiting another memory preserves its unfinished append operation", async () => {
  const s = setup(); s.store.setScope("a:solo");
  await s.store.save("append", "a:solo", { ...value, memoryId: "memory-a" });
  assert.equal((await s.store.load("append", "a:solo", "memory-b"))?.memoryId, "memory-a");
  await assert.rejects(s.store.save("append", "a:solo", { ...value, memoryId: "memory-b" }), /diğer anı/);
});
test("verified login prunes other-owner and expired drafts even without opening their screen", async () => {
  const s = setup(); s.store.setScope("a:solo"); await s.store.save("create", "a:solo", value);
  const restarted = createMemoryDraftStore(s.deps); restarted.setScope("b:solo"); await restarted.idle();
  assert.equal(s.disk.size, 0);
  restarted.setScope("b:solo"); await restarted.save("create", "b:solo", value);
  const later = createMemoryDraftStore({ ...s.deps, now: () => s.deps.now() + 8 * 86400000 });
  later.setScope("b:solo"); await later.idle(); assert.equal(s.disk.size, 0);
});
test("cleanup from another detail route cannot erase an unfinished append draft", async () => {
  const s = setup(); s.store.setScope("a:solo");
  await s.store.save("append", "a:solo", { ...value, memoryId: "memory-a" });
  await s.store.clear("append", "a:solo", "memory-b");
  assert.equal((await s.store.load("append", "a:solo"))?.memoryId, "memory-a");
});
