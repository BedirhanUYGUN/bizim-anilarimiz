import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import vm from "node:vm";
import { MutationCache, MutationObserver, QueryCache, QueryClient, QueryObserver, onlineManager } from "@tanstack/query-core";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url));
const nativeRequire = createRequire(import.meta.url);
const privateKeys = [
  ["memories"], ["memories", { id: "old-memory" }], ["memories", "map"],
  ["memories", "proof-eligible"], ["bucket-list"], ["future-capsules"],
  ["special-dates"], ["dashboard"], ["me"], ["couple", "restorable"],
];
const couple = { id: "new-couple", status: "active", members: [] };
const tick = () => new Promise((resolveTick) => setTimeout(resolveTick, 0));

function setup(apiOverrides = {}) {
  let client;
  const api = {
    redeemInvite: async () => couple,
    restoreCouple: async () => couple,
    acceptRestoreRequest: async () => couple,
    updateCouple: async (data) => ({ ...couple, ...data }),
    login: async ({ email }) => ({ user: { id: email }, access_token: "new-access", refresh_token: "new-refresh" }),
    logout: async () => {},
    ...apiOverrides,
  };
  const modules = new Map();
  function load(path) {
    const filename = resolve(here, path);
    if (modules.has(filename)) return modules.get(filename).exports;
    const source = readFileSync(filename, "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    const module = { exports: {} };
    modules.set(filename, module);
    const requireLocal = (specifier) => {
      if (specifier === "@tanstack/react-query") {
        return { QueryClient, QueryCache, MutationCache, useQueryClient: () => client, useMutation: (options) => {
          const observer = new MutationObserver(client, options);
          observer.subscribe(() => {});
          const result = observer.getCurrentResult();
          return { ...result, mutateAsync: result.mutate, mutate: (...args) => { void result.mutate(...args).catch(() => {}); } };
        } };
      }
      if (specifier.endsWith("/api/client")) return { api, ApiError: class extends Error {}, apiAuth: { setAccessToken() {}, resetReady() {}, resetRefresh() {}, markReady() {} } };
      if (specifier === "./observability") return { captureException() {} };
      if (specifier === "react") return {
        createContext: () => ({ Provider: "provider" }), useContext: () => null,
        useEffect() {}, useState: (value) => [value, () => {}], useRef: (current) => ({ current }),
      };
      if (specifier === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }) };
      if (specifier === "expo-linking") return {};
      if (specifier === "expo-router") return { router: { replace() {} } };
      if (specifier.endsWith("/lib/pendingInvitation")) return { pendingInvitation: { getSnapshot: () => ({ invitation: null, notice: null }) } };
      if (specifier.endsWith("/lib/notifications")) return { getExpoPushToken: async () => null };
      if (specifier.endsWith("/lib/session")) return {
        sessionFromResponse: (value) => value, saveSession: async () => {}, clearSession: async () => {},
      };
      if (specifier.endsWith("/context/AuthContext")) {
        return { useAuth: () => ({ status: "authenticated", session: { user: { id: "user-1" } } }) };
      }
      if (specifier.startsWith(".")) return load(resolve(dirname(filename), `${specifier}.ts`));
      return nativeRequire(specifier);
    };
    vm.runInThisContext(`(function(require,module,exports){${outputText}\n})`, { filename })(requireLocal, module, module.exports);
    return module.exports;
  }
  client = load("./queryClient.ts").queryClient;
  client.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
  function mutate(name, variables, callbacks) {
    const modulePath = name.includes("Bucket") ? "../hooks/useBucketList.ts"
      : name.includes("Capsule") ? "../hooks/useCapsules.ts"
      : name.includes("Memory") || name === "useAddComment" ? "../hooks/useMemories.ts"
      : name === "useUpdateCouple" || name === "useUpdateProfile" ? "../hooks/useProfile.ts" : "../hooks/useCouple.ts";
    return load(modulePath)[name]("old-memory").mutateAsync(variables, callbacks);
  }
  function seed() {
    for (const key of privateKeys) client.setQueryData(key, { secret: "old-relationship" });
    client.setQueryData(["couple"], { id: "old-couple", status: "active" });
    client.setQueryData(["public-settings"], "keep");
  }
  return { client, mutate, seed, load };
}

test("private boundary listeners are synchronous, removable, and cannot prevent cache clearing", () => {
  const { client, seed, load } = setup(); seed();
  const cache = load("./relationshipCache.ts");
  const seen = [];
  const remove = cache.subscribePrivateCacheEpoch(() => seen.push(cache.getPrivateCacheEpoch()));
  cache.subscribePrivateCacheEpoch(() => { throw new Error("native bridge unavailable"); });
  cache.subscribePrivateCacheEpoch(() => seen.push("last"));
  assert.doesNotThrow(() => cache.clearSessionCache(client));
  assert.deepEqual(seen, [1, "last"]);
  assert.equal(client.getQueryData(["memories"]), undefined);
  remove(); cache.clearSessionCache(client);
  assert.deepEqual(seen, [1, "last", "last"]);
  client.clear();
});

test("delete rolls back every filtered timeline without treating detail or proof data as pages", async () => {
  let rejectDelete;
  const { client, mutate } = setup({ deleteMemory: () => new Promise((_resolve, reject) => { rejectDelete = reject; }) });
  const memory = { id: "old-memory", text: "old" };
  const page = { pages: [[memory, { id: "other" }]], pageParams: [0] };
  const filteredKey = ["memories", { q: "old" }];
  client.setQueryData(["memories"], page);
  client.setQueryData(filteredKey, page);
  client.setQueryData(["memories", { id: "old-memory" }], memory);
  client.setQueryData(["memories", "proof-eligible"], [memory]);
  client.setQueryData(["memories", "map"], []);
  const pending = mutate("useDeleteMemory", "old-memory");
  const rejected = assert.rejects(pending, /network/);
  await tick();
  assert.deepEqual(client.getQueryData(filteredKey).pages[0].map((row) => row.id), ["other"]);
  assert.equal(client.getQueryData(["memories", { id: "old-memory" }]), memory);
  assert.deepEqual(client.getQueryData(["memories", "proof-eligible"]), [memory]);
  rejectDelete(new Error("network"));
  await rejected;
  assert.deepEqual(client.getQueryData(filteredKey).pages, page.pages);
  assert.deepEqual(client.getQueryData(["memories"]).pages, page.pages);
  client.clear();
});

for (const [initialCouple, nextCouple] of [
  [{ id: "old-couple", status: "active", members: [] }, couple],
  [{ id: "old-couple", status: "active", members: [] }, null],
  [null, couple],
]) {
  test(`a couple refetch from ${initialCouple?.id ?? "solo"} to ${nextCouple?.id ?? "solo"} clears the previous private scope`, async () => {
    const { client, seed, load } = setup();
    const cache = load("./relationshipCache.ts");
    let current = initialCouple;
    const observer = new QueryObserver(client, {
      queryKey: ["couple"], enabled: false, queryFn: async () => current,
    });
    const unsubscribe = observer.subscribe(() => {});
    await observer.refetch();
    seed();
    client.setQueryData(["couple"], initialCouple);
    const previousEpoch = cache.getPrivateCacheEpoch();
    current = nextCouple;
    await observer.refetch();
    for (const key of privateKeys) assert.equal(client.getQueryData(key), undefined, `stale ${JSON.stringify(key)}`);
    assert.deepEqual(observer.getCurrentResult().data, nextCouple);
    assert.equal(cache.getPrivateCacheEpoch(), previousEpoch + 1);
    unsubscribe();
    client.clear();
  });
}

test("a partner relationship change clears active domain observers and rejects late old query data", async () => {
  const { client, seed } = setup();
  await client.fetchQuery({ queryKey: ["couple"], queryFn: async () => ({ id: "old-couple" }) });
  seed();
  let finishOld;
  const memoryObserver = new QueryObserver(client, {
    queryKey: ["memories", "map"], enabled: false,
    queryFn: () => new Promise((resolveRequest) => { finishOld = resolveRequest; }),
  });
  const unsubscribe = memoryObserver.subscribe(() => {});
  const pending = memoryObserver.refetch();
  await client.fetchQuery({ queryKey: ["couple"], queryFn: async () => null });
  assert.equal(memoryObserver.getCurrentResult().data, undefined);
  finishOld(["private-old-pin"]);
  await pending;
  await tick();
  assert.equal(client.getQueryData(["memories", "map"]), undefined);
  unsubscribe();
  client.clear();
});

test("failed couple requests and couple subqueries cannot replace the accepted relationship scope", async () => {
  const { client, seed, load } = setup();
  const cache = load("./relationshipCache.ts");
  await client.fetchQuery({ queryKey: ["couple"], queryFn: async () => ({ id: "old-couple" }) });
  seed();
  const epoch = cache.getPrivateCacheEpoch();
  await assert.rejects(client.fetchQuery({ queryKey: ["couple"], queryFn: async () => { throw new Error("offline"); } }), /offline/);
  await client.fetchQuery({ queryKey: ["couple", "restorable"], queryFn: async () => ({ id: "other-couple" }) });
  assert.equal(cache.getPrivateCacheEpoch(), epoch);
  assert.equal(client.getQueryData(["memories"]).secret, "old-relationship");
  client.clear();
});

test("initial and unchanged couple fetches preserve current-scope drafts and cached data", async () => {
  const { client, seed, load } = setup();
  const cache = load("./relationshipCache.ts");
  const filters = load("../state/feedFilters.ts");
  seed();
  filters.setFeedSearchText("current draft");
  const epoch = cache.getPrivateCacheEpoch();
  const observer = new QueryObserver(client, {
    queryKey: ["couple"], enabled: false,
    queryFn: async () => ({ id: "old-couple", status: "active", members: [] }),
  });
  const unsubscribe = observer.subscribe(() => {});
  await observer.refetch();
  await observer.refetch();
  assert.equal(cache.getPrivateCacheEpoch(), epoch);
  assert.equal(client.getQueryData(["memories"]).secret, "old-relationship");
  assert.equal(filters.useFeedFilters().searchText, "current draft");
  unsubscribe();
  client.clear();
});

test("an accepted local relationship change is not cleared again by the next couple refetch", async () => {
  const { client, mutate, load } = setup();
  const cache = load("./relationshipCache.ts");
  await client.fetchQuery({ queryKey: ["couple"], queryFn: async () => ({ id: "old-couple" }) });
  await mutate("useRedeemInvite", "code");
  const epoch = cache.getPrivateCacheEpoch();
  client.setQueryData(["memories"], ["new-relationship-memory"]);
  await client.fetchQuery({ queryKey: ["couple"], queryFn: async () => couple });
  assert.equal(cache.getPrivateCacheEpoch(), epoch);
  assert.deepEqual(client.getQueryData(["memories"]), ["new-relationship-memory"]);
  client.clear();
});

test("auth cache clearing forgets the previous couple baseline", async () => {
  const { client, load } = setup();
  const cache = load("./relationshipCache.ts");
  await client.fetchQuery({ queryKey: ["couple"], queryFn: async () => ({ id: "old-couple" }) });
  cache.clearSessionCache(client);
  const epoch = cache.getPrivateCacheEpoch();
  client.setQueryData(["memories"], ["current-user-memory"]);
  await client.fetchQuery({ queryKey: ["couple"], queryFn: async () => couple });
  assert.equal(cache.getPrivateCacheEpoch(), epoch);
  assert.deepEqual(client.getQueryData(["memories"]), ["current-user-memory"]);
  client.clear();
});

for (const [name, variables, expectedCouple] of [
  ["useRedeemInvite", "code", couple],
  ["useRestoreCouple", undefined, couple],
  ["useAcceptRestoreRequest", "old-couple", couple],
  ["useUpdateCouple", { status: "archived" }, null],
]) {
  test(`${name} removes previous relationship data from every private cache`, async () => {
    const { client, mutate, seed } = setup();
    seed();
    await mutate(name, variables);
    for (const key of privateKeys) assert.equal(client.getQueryData(key), undefined, `stale ${JSON.stringify(key)}`);
    assert.deepEqual(client.getQueryData(["couple"]), expectedCouple);
    assert.equal(client.getQueryData(["public-settings"]), "keep");
    client.clear();
  });
}

test("relationship change clears an active observer immediately and awaits its fresh request", async () => {
  const { client, mutate, seed } = setup();
  seed();
  let finish;
  const observer = new QueryObserver(client, {
    queryKey: ["memories", "map"], staleTime: Infinity,
    queryFn: () => new Promise((resolveRequest) => { finish = resolveRequest; }),
  });
  const unsubscribe = observer.subscribe(() => {});
  let settled = false;
  const mutation = mutate("useRedeemInvite", "code").then(() => { settled = true; });
  await tick();
  assert.equal(observer.getCurrentResult().data, undefined);
  assert.equal(settled, false, "mutation must wait for the current-scope refetch");
  finish(["new-scope-pin"]);
  await mutation;
  assert.deepEqual(observer.getCurrentResult().data, ["new-scope-pin"]);
  unsubscribe();
  client.clear();
});

test("late previous-scope response cannot repopulate cache after disband", async () => {
  const { client, mutate, seed } = setup();
  seed();
  let finishOld;
  const oldRequest = client.fetchQuery({
    queryKey: ["memories", "map"],
    queryFn: () => new Promise((resolveRequest) => { finishOld = resolveRequest; }),
  }).catch(() => {});
  await mutate("useUpdateCouple", { status: "archived" });
  finishOld(["private-old-pin"]);
  await oldRequest;
  await tick();
  assert.equal(client.getQueryData(["memories", "map"]), undefined);
  client.clear();
});

for (const [hook, method] of [
  ["useCreateRestoreRequest", "createRestoreRequest"],
  ["useDeclineRestoreRequest", "declineRestoreRequest"],
  ["useCancelRestoreRequest", "cancelRestoreRequest"],
]) {
  test(`${hook} stores the server's answer over an older read and keeps private data`, async () => {
    const answer = { restorable: true, request: { status: "pending" } };
    const { client, mutate, seed, load } = setup({ [method]: async () => answer });
    seed();
    const epoch = load("./relationshipCache.ts").getPrivateCacheEpoch();
    let finishOld;
    const oldRead = client.fetchQuery({
      queryKey: ["couple", "restorable"], queryFn: () => new Promise((resolveRequest) => { finishOld = resolveRequest; }),
    }).catch(() => {});
    await mutate(hook);
    finishOld({ restorable: true, request: null });
    await oldRead; await tick();
    assert.deepEqual(client.getQueryData(["couple", "restorable"]), answer);
    assert.equal(client.getQueryData(["memories"]).secret, "old-relationship");
    assert.equal(load("./relationshipCache.ts").getPrivateCacheEpoch(), epoch);
    client.clear();
  });
}

for (const [hook, method] of [
  ["useAcceptRestoreRequest", "acceptRestoreRequest"],
  ["useDeclineRestoreRequest", "declineRestoreRequest"],
]) {
  test(`${hook} sends the given request id; a rejection re-reads the state without dropping private data`, async () => {
    const sent = [];
    const { client, mutate, seed } = setup({ [method]: async (...args) => { sent.push(args); throw new Error("withdrawn"); } });
    seed();
    await assert.rejects(mutate(hook, "old-couple"), /withdrawn/);
    assert.deepEqual(sent, [["old-couple"]]);
    assert.equal(client.getQueryState(["couple"]).isInvalidated, true);
    assert.equal(client.getQueryState(["couple", "restorable"]).isInvalidated, true);
    assert.equal(client.getQueryData(["memories"]).secret, "old-relationship");
    client.clear();
  });
}

test("failed pairing keeps the current relationship data", async () => {
  const { client, mutate, seed } = setup({ redeemInvite: async () => { throw new Error("invalid invite"); } });
  seed();
  await assert.rejects(mutate("useRedeemInvite", "bad-code"), /invalid invite/);
  assert.equal(client.getQueryData(["memories"]).secret, "old-relationship");
  client.clear();
});

for (const [hook, method, variables] of [
  ["useDeleteMemory", "deleteMemory", "old-memory"],
  ["useUpdateMemory", "updateMemory", { text: "edited" }],
  ["useDeleteMemoryMedia", "deleteMemoryMedia", "media-1"],
  ["useDeleteBucketItem", "deleteBucketItem", "bucket-1"],
  ["useUpdateBucketItem", "updateBucketItem", { id: "bucket-1", data: { title: "edited" } }],
]) {
  test(`${hook} cannot roll back old private data after a relationship boundary`, async () => {
    let rejectRequest;
    const { client, mutate, seed } = setup({
      [method]: () => new Promise((_resolveRequest, reject) => { rejectRequest = reject; }),
    });
    seed();
    const memory = { id: "old-memory", text: "old", media: [{ id: "media-1" }], comments: [] };
    client.setQueryData(["memories"], { pages: [[memory]], pageParams: [0] });
    client.setQueryData(["memories", { id: "old-memory" }], memory);
    client.setQueryData(["memories", "map"], [{ memory_id: "old-memory" }]);
    client.setQueryData(["bucket-list"], { pages: [[{ id: "bucket-1", title: "old" }]], pageParams: [0] });
    const pending = mutate(hook, variables).catch(() => {});
    await tick();
    await mutate("useRedeemInvite", "new-code");
    rejectRequest(new Error("late failure"));
    await pending;
    for (const key of privateKeys) assert.equal(client.getQueryData(key), undefined, `rollback restored ${JSON.stringify(key)}`);
    client.clear();
  });
}

test("late add-media success cannot restore old memory after a relationship boundary", async () => {
  let finishRequest;
  const { client, mutate, seed } = setup({
    addMemoryMedia: () => new Promise((resolveRequest) => { finishRequest = resolveRequest; }),
  });
  seed();
  const pending = mutate("useAddMemoryMedia", [{ storage_path: "old.jpg", media_type: "photo" }]);
  await tick();
  await mutate("useRedeemInvite", "new-code");
  finishRequest({ id: "old-memory", media: [{ url: "private-old-url" }] });
  await pending;
  assert.equal(client.getQueryData(["memories", { id: "old-memory" }]), undefined);
  client.clear();
});

test("login and user replacement clear mounted private results before adopting the next identity", async () => {
  const { client, seed, load } = setup();
  const auth = load("../context/AuthContext.tsx").AuthProvider({ children: null }).props.value;
  seed();
  const observer = new QueryObserver(client, {
    queryKey: ["memories", "map"], enabled: false,
    queryFn: async () => ["must-not-fetch-during-login"],
  });
  const unsubscribe = observer.subscribe(() => {});
  await auth.signIn("user-a", "password");
  assert.equal(observer.getCurrentResult().data, undefined);
  for (const key of privateKeys) assert.equal(client.getQueryData(key), undefined);
  seed();
  await auth.signIn("user-b", "password");
  for (const key of privateKeys) assert.equal(client.getQueryData(key), undefined);
  assert.equal(client.getQueryData(["couple"]), undefined);
  unsubscribe();
  client.clear();
});

test("logout resets mounted observer data and discards a late private query response", async () => {
  const { client, seed, load } = setup();
  const auth = load("../context/AuthContext.tsx").AuthProvider({ children: null }).props.value;
  await auth.signIn("user-a", "password");
  seed();
  let finishOld;
  const observer = new QueryObserver(client, {
    queryKey: ["memories", "map"], staleTime: Infinity,
    queryFn: () => new Promise((resolveRequest) => { finishOld = resolveRequest; }),
  });
  const unsubscribe = observer.subscribe(() => {});
  const pending = observer.refetch();
  await auth.signOut();
  assert.equal(observer.getCurrentResult().data, undefined);
  finishOld(["late-old-private-pin"]);
  await pending;
  await tick();
  assert.equal(client.getQueryData(["memories", "map"]), undefined);
  unsubscribe();
  client.clear();
});

for (const [hook, method, variables, key, fresh] of [
  ["useUpdateProfile", "updateMe", { full_name: "old edit" }, ["me"], { full_name: "new user" }],
  ["useAddComment", "addComment", "old comment", ["memories", { id: "old-memory" }], { id: "new-memory", comments: [] }],
  ["useCreateCapsule", "createCapsule", { title: "old title", message: "private", open_at: "2027-01-01" }, ["future-capsules"], []],
]) {
  test(`${hook} stops when the private scope changes during optimistic query cancellation`, async () => {
    let calls = 0;
    const { client, mutate, seed } = setup({ [method]: async () => { calls += 1; return fresh; } });
    seed();
    let release;
    const gate = new Promise((resolveGate) => { release = resolveGate; });
    const originalCancel = client.cancelQueries.bind(client);
    client.cancelQueries = async (...args) => { await gate; return originalCancel(...args); };
    const pending = mutate(hook, variables).catch(() => {});
    await tick();
    await mutate("useRedeemInvite", "new-code");
    client.setQueryData(key, fresh);
    release();
    await pending;
    assert.equal(calls, 0, "must not send an old operation with the new scope credentials");
    assert.deepEqual(client.getQueryData(key), fresh);
    client.clear();
  });
}

test("add-media accepts a newly created memory id and preserves its operation id", async () => {
  let received;
  const updated = { id: "just-created", media: [{ id: "uploaded" }] };
  const { client, mutate } = setup({ addMemoryMedia: async (...args) => { received = args; return updated; } });
  const media = [{ storage_path: "new.jpg", media_type: "photo" }];
  await mutate("useAddMemoryMedia", { memoryId: "just-created", media, clientOperationId: "operation-1" });
  assert.deepEqual(received, ["just-created", media, "operation-1"]);
  assert.deepEqual(client.getQueryData(["memories", { id: "just-created" }]), updated);
  client.clear();
});

test("a mutation paused offline cannot send old variables after a private scope change", async () => {
  let calls = 0;
  const { client, mutate, load } = setup({ redeemInvite: async () => { calls += 1; return couple; } });
  onlineManager.setOnline(false);
  try {
    const pending = mutate("useRedeemInvite", "old-invite-code").catch(() => {});
    await tick();
    assert.equal(calls, 0);
    await load("./relationshipCache.ts").resetRelationshipCache(client, null);
    onlineManager.setOnline(true);
    await client.resumePausedMutations();
    await pending;
    assert.equal(calls, 0, "resume must not send old private variables");
  } finally {
    onlineManager.setOnline(true);
    client.clear();
  }
});

test("a successful relationship mutation still delivers its own current-scope UI callback", async () => {
  const { client, mutate } = setup();
  let successes = 0;
  await mutate("useRedeemInvite", "code", { onSuccess: () => { successes += 1; } });
  assert.equal(successes, 1);
  client.clear();
});

test("per-call callbacks from a previous private scope are discarded", async () => {
  let finish;
  const { client, mutate } = setup({ addMemoryMedia: () => new Promise((resolveRequest) => { finish = resolveRequest; }) });
  let successes = 0;
  const pending = mutate("useAddMemoryMedia", [], { onSuccess: () => { successes += 1; } });
  await tick();
  await mutate("useRedeemInvite", "code");
  finish({ id: "old-memory", media: [] });
  await pending;
  assert.equal(successes, 0);
  client.clear();
});

test("identity replacement clears the previous user's search and media filter", async () => {
  const { client, load } = setup();
  const filters = load("../state/feedFilters.ts");
  const auth = load("../context/AuthContext.tsx").AuthProvider({ children: null }).props.value;
  filters.setFeedSearchText("old private search");
  filters.setFeedMediaFilter("photo");
  await auth.signIn("new-user", "password");
  assert.deepEqual(filters.useFeedFilters(), { searchText: "", mediaFilter: "all" });
  client.clear();
});

test("captured mutateAsync from an old render cannot submit after a private scope change", async () => {
  let calls = 0;
  const { client, load } = setup({ addMemoryMedia: async () => { calls += 1; return { id: "memory", media: [] }; } });
  const useAddMemoryMedia = load("../hooks/useMemories.ts").useAddMemoryMedia;
  const previous = useAddMemoryMedia("memory").mutateAsync;
  await load("./relationshipCache.ts").resetRelationshipCache(client, couple);
  await assert.rejects(previous([]), /hesap veya partner değişti/);
  assert.equal(calls, 0);
  await useAddMemoryMedia("memory").mutateAsync([]);
  assert.equal(calls, 1, "the current render can submit normally");
  client.clear();
});

test("captured mutate from an old render cannot submit after a private scope change", async () => {
  let calls = 0;
  const { client, load } = setup({ addMemoryMedia: async () => { calls += 1; return { id: "memory", media: [] }; } });
  const useAddMemoryMedia = load("../hooks/useMemories.ts").useAddMemoryMedia;
  const previous = useAddMemoryMedia("memory").mutate;
  await load("./relationshipCache.ts").resetRelationshipCache(client, couple);
  previous([]);
  await tick();
  assert.equal(calls, 0);
  useAddMemoryMedia("memory").mutate([]);
  await tick();
  assert.equal(calls, 1, "the current render can submit normally");
  client.clear();
});
