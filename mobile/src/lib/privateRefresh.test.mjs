import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { QueryClient, QueryObserver } from "@tanstack/query-core";
import ts from "typescript";

function loadCache() {
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync(new URL("./relationshipCache.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`)(() => ({ resetFeedFilters() {} }), module, module.exports);
  return module.exports;
}

test("reconnect validates the couple before opening the network gate and coalesces concurrent refreshes", async () => {
  const cache = loadCache();
  assert.equal(typeof cache.createPrivateRefreshCoordinator, "function");
  const events = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const observer = new QueryObserver(client, {
    queryKey: ["memories", { q: "old" }], initialData: "cached", staleTime: Infinity,
    queryFn: async () => { events.push("private-fetch"); return "new"; },
  });
  const stop = observer.subscribe(() => {});
  let finishCouple;
  const refresh = cache.createPrivateRefreshCoordinator(client, {
    getUserId: () => "alice",
    refetchCouple: () => { events.push("couple"); return new Promise((resolve) => { finishCouple = resolve; }); },
    onBoundaryReady: () => { events.push("online"); return true; },
  });
  const first = refresh("reconnect");
  const second = refresh("reconnect");
  await Promise.resolve();
  assert.deepEqual(events, ["couple"]);
  finishCouple();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(events, ["couple", "online", "private-fetch"]);
  assert.equal(observer.getCurrentResult().data, "new");
  stop(); client.clear();
});

test("a logout or account change during couple refresh never opens the gate for the old identity", async () => {
  const cache = loadCache();
  assert.equal(typeof cache.createPrivateRefreshCoordinator, "function");
  const client = new QueryClient();
  let user = "alice";
  let finish;
  let ready = 0;
  const refresh = cache.createPrivateRefreshCoordinator(client, {
    getUserId: () => user,
    refetchCouple: () => new Promise((resolve) => { finish = resolve; }),
    onBoundaryReady: () => { ready++; return true; },
  });
  const pending = refresh("reconnect");
  await Promise.resolve();
  user = "bob";
  finish();
  assert.equal(await pending, false);
  assert.equal(ready, 0);
  client.clear();
});

test("rapid resume events have a cooldown but an explicit refresh can request new data", async () => {
  const cache = loadCache();
  assert.equal(typeof cache.createPrivateRefreshCoordinator, "function");
  const client = new QueryClient();
  let clock = 1000;
  let calls = 0;
  const refresh = cache.createPrivateRefreshCoordinator(client, {
    getUserId: () => "alice", now: () => clock,
    refetchCouple: async () => { calls++; }, onBoundaryReady: () => true,
  });
  await refresh("resume");
  clock += 50;
  await refresh("resume");
  assert.equal(calls, 1);
  await refresh("manual");
  assert.equal(calls, 2);
  client.clear();
});

test("a failed boundary check leaves private work gated and reports a retryable UI failure", async () => {
  const cache = loadCache();
  const client = new QueryClient();
  let opened = 0;
  let reported = 0;
  const refresh = cache.createPrivateRefreshCoordinator(client, {
    getUserId: () => "alice",
    refetchCouple: async () => { throw new Error("offline"); },
    onBoundaryReady: () => { opened++; return true; },
    onError: () => { reported++; },
  });
  await assert.rejects(refresh("manual"), /offline/);
  assert.equal(opened, 0);
  assert.equal(reported, 1);
  client.clear();
});

test("a burst closes the private gate once, never again after its boundary was accepted", async () => {
  const cache = loadCache();
  const client = new QueryClient();
  let starts = 0;
  let finish;
  const refresh = cache.createPrivateRefreshCoordinator(client, {
    getUserId: () => "alice", beforeBoundary: () => { starts++; },
    refetchCouple: () => new Promise((resolve) => { finish = resolve; }),
    onBoundaryReady: () => true,
  });
  const first = refresh("reconnect");
  const second = refresh("notification");
  await Promise.resolve();
  assert.equal(starts, 1);
  finish();
  await Promise.all([first, second]);
  client.clear();
});
