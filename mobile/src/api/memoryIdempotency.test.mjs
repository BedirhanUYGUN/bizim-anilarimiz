import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { QueryClient } from "@tanstack/query-core";
import ts from "typescript";

const tick = () => new Promise((resolve) => setImmediate(resolve));

function transpile(path) {
  return ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

function setup(options = {}) {
  const cacheModule = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${transpile("../lib/relationshipCache.ts")}\n})`)(
    () => ({ resetFeedFilters() {} }), cacheModule, cacheModule.exports,
  );
  const cache = cacheModule.exports;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const module = { exports: {} };
  const calls = [];
  const requests = [];
  const keysModule = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${transpile("../lib/queryKeys.ts")}\n})`)(
    () => ({}), keysModule, keysModule.exports,
  );
  const requireLocal = (specifier) => specifier.endsWith("/relationshipCache") ? cache
    : specifier.endsWith("/queryKeys") ? keysModule.exports
      : { captureException: () => {}, createRequestId: () => "request-test" };
  const fetchLocal = async (url, init) => {
    calls.push({ url, payload: init.body ? JSON.parse(init.body) : undefined });
    requests.push({ url, init });
    if (options.fetch) return options.fetch(url, init, requests.length);
    return new Response(JSON.stringify({ id: "memory-1", media: [] }), { status: 200 });
  };
  vm.runInThisContext(`(function(require,module,exports,fetch,process,__DEV__){${transpile("./client.ts")}\nexports.ensureRefresh = ensureRefresh;\n})`)(
    requireLocal, module, module.exports, fetchLocal,
    { env: { EXPO_PUBLIC_API_URL: "https://unit.test" } }, false,
  );
  module.exports.apiAuth.setAccessToken("test-token");
  if (options.ready !== false) module.exports.apiAuth.markReady();
  return { api: module.exports.api, apiAuth: module.exports.apiAuth,
    refresh: module.exports.ensureRefresh, calls, requests, cache, client };
}

test("create and append send the operation ID in the agreed JSON body", async () => {
  const { api, calls } = setup();
  const operationId = "11111111-1111-4111-8111-111111111111";
  const media = [{ storage_path: "memories/photo.jpg", media_type: "photo" }];
  await api.createMemory({ text: "memory", media, client_operation_id: operationId });
  await api.addMemoryMedia("memory-1", media, operationId);
  assert.equal(calls[0].payload.client_operation_id, operationId);
  assert.deepEqual(calls[1], {
    url: "https://unit.test/memories/memory-1/media",
    payload: { media, client_operation_id: operationId },
  });
});

test("existing callers without an operation ID keep the previous body contract", async () => {
  const { api, calls } = setup();
  await api.createMemory({ text: "old caller" });
  await api.addMemoryMedia("memory-1", []);
  assert.deepEqual(calls[0].payload, { text: "old caller" });
  assert.deepEqual(calls[1].payload, { media: [] });
});

test("archive search sends bounded paging and literal Turkish text/media filters", async () => {
  const { api, calls } = setup();
  await api.listMemoriesPaged(20, 40, { q: "  İyi %_\\ anı  ", media_type: "photo" });
  const url = new URL(calls[0].url);
  assert.equal(url.searchParams.get("limit"), "20");
  assert.equal(url.searchParams.get("offset"), "40");
  assert.equal(url.searchParams.get("q"), "İyi %_\\ anı");
  assert.equal(url.searchParams.get("media_type"), "photo");
});

test("unfiltered archive paging keeps the original URL and omits an empty query", async () => {
  const { api, calls } = setup();
  await api.listMemoriesPaged(20, 0);
  await api.listMemoriesPaged(20, 0, { q: "   " });
  assert.equal(calls[0].url, "https://unit.test/memories?limit=20&offset=0");
  assert.equal(calls[1].url, calls[0].url);
});

for (const boundary of ["session", "relationship"]) {
  test(`a ${boundary} change during 401 refresh cannot replay an old POST or replace the new token`, async () => {
    const s = setup({ fetch: (_url, _init, attempt) => new Response("{}", { status: attempt === 1 ? 401 : 200 }) });
    let finishRefresh;
    s.apiAuth.setRefreshHandler(() => new Promise((resolve) => { finishRefresh = resolve; }));
    const pending = s.api.createMemory({ text: "old private memory" });
    const rejected = assert.rejects(pending, /hesap veya partner değişti/);
    await tick();
    assert.equal(s.requests.length, 1);
    if (boundary === "session") s.cache.clearSessionCache(s.client);
    else await s.cache.resetRelationshipCache(s.client, { id: "new-couple" });
    s.apiAuth.setAccessToken("new-scope-token");
    finishRefresh("old-refreshed-token");
    await rejected;
    assert.equal(s.requests.length, 1, "the old POST must never be retried after its owner changes");
    s.apiAuth.setRefreshHandler(null);
    await s.api.createMemory({ text: "new private memory" });
    assert.equal(s.requests[1].init.headers.Authorization, "Bearer new-scope-token");
    s.client.clear();
  });
}

test("a same-scope token refresh retries the identical POST with the refreshed token", async () => {
  const s = setup({ fetch: (_url, _init, attempt) => new Response("{}", { status: attempt === 1 ? 401 : 200 }) });
  s.apiAuth.setRefreshHandler(async () => "refreshed-token");
  await s.api.createMemory({ text: "same private memory", client_operation_id: "operation-1" });
  assert.equal(s.requests.length, 2);
  assert.equal(s.requests[0].init.headers.Authorization, "Bearer test-token");
  assert.equal(s.requests[1].init.headers.Authorization, "Bearer refreshed-token");
  assert.equal(s.requests[1].init.body, s.requests[0].init.body);
  s.client.clear();
});

test("a scope change while waiting for auth readiness cancels a private POST before fetch", async () => {
  const s = setup({ ready: false });
  const pending = s.api.createMemory({ text: "old queued memory" });
  const rejected = assert.rejects(pending, /hesap veya partner değişti/);
  s.cache.clearSessionCache(s.client);
  s.apiAuth.setAccessToken("new-user-token");
  s.apiAuth.markReady();
  await rejected;
  assert.equal(s.requests.length, 0);
  s.client.clear();
});

test("login skips the private readiness barrier", async () => {
  const s = setup({ ready: false });
  const pending = s.api.login({ email: "user@example.test", password: "test-password" });
  s.cache.clearSessionCache(s.client);
  await pending;
  assert.equal(s.requests.length, 1);
  s.client.clear();
});

test("ZIP export cannot retry with a new scope after waiting for refresh", async () => {
  const s = setup({ fetch: (_url, _init, attempt) => new Response("zip", { status: attempt === 1 ? 401 : 200 }) });
  let finishRefresh;
  s.apiAuth.setRefreshHandler(() => new Promise((resolve) => { finishRefresh = resolve; }));
  const pending = s.api.exportMemoriesZip();
  const rejected = assert.rejects(pending, /hesap veya partner değişti/);
  await tick();
  await s.cache.resetRelationshipCache(s.client, { id: "new-couple" });
  s.apiAuth.setAccessToken("new-scope-token");
  finishRefresh("old-refreshed-token");
  await rejected;
  assert.equal(s.requests.length, 1);
  s.client.clear();
});

test("a new auth identity starts its own refresh flight and an old finally cannot clear it", async () => {
  const s = setup({ fetch: (_url, init) => new Response("{}", {
    status: init.headers.Authorization === "Bearer user-b-refreshed" ? 200 : 401,
  }) });
  const refreshes = [];
  s.apiAuth.setRefreshHandler(() => new Promise((resolve) => { refreshes.push(resolve); }));
  const old = s.api.createMemory({ text: "user-a" });
  const rejected = assert.rejects(old, /hesap veya partner değişti/);
  await tick();
  s.cache.clearSessionCache(s.client);
  s.apiAuth.resetRefresh?.();
  s.apiAuth.setAccessToken("user-b-token");
  const current = s.api.createMemory({ text: "user-b" });
  await tick();
  try {
    assert.equal(refreshes.length, 2, "the new user must not join the old refresh promise");
    refreshes[0]("user-a-stale-token");
    await rejected;
    const sibling = s.api.createMemory({ text: "user-b-sibling" });
    await tick();
    assert.equal(refreshes.length, 2, "old finally must preserve the new user's pending refresh");
    refreshes[1]("user-b-refreshed");
    await Promise.all([current, sibling]);
    assert.equal(s.requests.filter(({ init }) => init.headers.Authorization === "Bearer user-a-stale-token").length, 0);
  } finally {
    for (const resolve of refreshes) resolve("user-b-refreshed");
    await Promise.allSettled([rejected, current]);
    s.client.clear();
  }
});

test("a relationship-only boundary shares its same-user refresh flight", async () => {
  const s = setup({ fetch: (_url, init) => new Response("{}", {
    status: init.headers.Authorization === "Bearer same-user-refreshed" ? 200 : 401,
  }) });
  const refreshes = [];
  s.apiAuth.setRefreshHandler(() => new Promise((resolve) => { refreshes.push(resolve); }));
  const old = s.api.createMemory({ text: "old relationship" });
  const rejected = assert.rejects(old, /hesap veya partner değişti/);
  await tick();
  await s.cache.resetRelationshipCache(s.client, { id: "new-couple" });
  const current = s.api.createMemory({ text: "current relationship" });
  await tick();
  assert.equal(refreshes.length, 1);
  refreshes[0]("same-user-refreshed");
  await rejected;
  await current;
  assert.equal(s.requests.at(-1).init.headers.Authorization, "Bearer same-user-refreshed");
  s.client.clear();
});

test("logout device cleanup uses its captured token and never refreshes or drops a newer session", async () => {
  let refreshes = 0;
  let lostSessions = 0;
  const s = setup({ fetch: (url) => Response.json({}, { status: url.includes("/devices/") ? 401 : 200 }) });
  s.apiAuth.setAccessToken("new-user-token");
  s.apiAuth.setRefreshHandler(async () => { refreshes += 1; return "new-user-refreshed"; });
  s.apiAuth.setOnSessionLost(() => { lostSessions += 1; });
  await assert.rejects(s.api.unregisterDevice("old-device", "old-user-token"), { status: 401 });
  assert.equal(s.requests[0].init.headers.Authorization, "Bearer old-user-token");
  assert.equal(refreshes, 0);
  assert.equal(lostSessions, 0);
  await s.api.createMemory({ text: "new user" });
  assert.equal(s.requests[1].init.headers.Authorization, "Bearer new-user-token");
  s.client.clear();
});

test("a synchronously failing refresh handler does not poison the next refresh flight", async () => {
  const s = setup({ fetch: (_url, init) => Response.json({}, {
    status: init.headers.Authorization === "Bearer recovered-token" ? 200 : 401,
  }) });
  s.apiAuth.setRefreshHandler(() => { throw new Error("handler failed synchronously"); });
  await assert.rejects(s.api.listMemories(), { status: 401 });
  s.apiAuth.setRefreshHandler(async () => "recovered-token");
  await s.api.listMemories();
  assert.equal(s.requests.at(-1).init.headers.Authorization, "Bearer recovered-token");
  s.client.clear();
});

test("an auth boundary before a scheduled refresh starts detaches its old flight", async () => {
  const s = setup();
  let identity = "user-a";
  const refreshedUsers = [];
  s.apiAuth.setRefreshHandler(async () => {
    refreshedUsers.push(identity);
    return `${identity}-token`;
  });
  const old = s.refresh();
  identity = "user-b";
  s.apiAuth.resetRefresh();
  const current = s.refresh();
  assert.deepEqual(await Promise.all([old, current]), [null, "user-b-token"]);
  assert.deepEqual(refreshedUsers, ["user-b"]);
  s.client.clear();
});
