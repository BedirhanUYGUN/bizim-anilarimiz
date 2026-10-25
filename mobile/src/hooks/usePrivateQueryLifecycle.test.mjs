import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { QueryClient, focusManager, onlineManager } from "@tanstack/query-core";

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const deferred = () => { let resolve, reject; const promise = new Promise((yes,no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function compiled(path, require) {
  const module = { exports: {} };
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInThisContext(`(function(require,module,exports){${code}})`)(require,module,module.exports);
  return module.exports;
}

for (const changedCouple of [false,true]) test(`native foreground verifies ${changedCouple ? "changed" : "unchanged"} couple before a real paused mutation resumes`, async () => {
  const cache = compiled("../lib/relationshipCache.ts", () => ({ resetFeedFilters() {} }));
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 1, retryDelay: 0 }, queries: { retry: false } } });
  const effects = []; let appState; let networkRead = async () => ({ isConnected: true, isInternetReachable: true });
  let coupleRead = async () => ({ id: "old", status: "active", members: [] }); let checks = 0;
  const hook = compiled("./usePrivateQueryLifecycle.ts", (name) => {
    if (name === "react") return { useRef: (current) => ({ current }), useState: (value) => [value, () => {}], useCallback: (fn) => fn, useEffect: (fn) => effects.push(fn) };
    if (name === "react-native") return { AppState: { currentState: "active", addEventListener: (_name,fn) => { appState = fn; return { remove() {} }; } } };
    if (name === "expo-network") return { getNetworkStateAsync: () => networkRead(), addNetworkStateListener: () => ({ remove() {} }) };
    if (name === "@tanstack/react-query") return { focusManager, onlineManager, useQueryClient: () => client };
    if (name.endsWith("/relationshipCache")) return cache;
    if (name.endsWith("/queryKeys")) return { qk: { couple: () => ["couple"] } };
    if (name.endsWith("/AuthContext")) return { useAuth: () => ({ status: "authenticated", session: { user: { id: "user" } } }) };
    if (name.endsWith("/api/client")) return { api: { getOptionalCouple: async () => { checks++; const couple = await coupleRead(); cache.reconcileRelationshipCache(client,couple); return couple; } } };
    throw new Error(name);
  });
  onlineManager.setOnline(true); focusManager.setFocused(true); client.mount();
  hook.usePrivateQueryLifecycle(); const cleanups = effects.map((effect) => effect());
  const network = deferred(), couple = deferred(), firstRequest = deferred();
  let work;
  try {
    await tick(); await tick(); assert.equal(checks,1);
    const epoch = cache.getPrivateCacheEpoch(); let attempts = 0;
    const mutation = client.getMutationCache().build(client, { retry: 1, retryDelay: 0, mutationFn: async () => {
      cache.assertPrivateCacheEpoch(epoch);
      attempts++;
      if (attempts === 1) return firstRequest.promise;
      return "sent";
    } });
    work = mutation.execute({}); const settled = work.then((value) => ({ value }), (error) => ({ error }));
    await tick(); appState("background"); firstRequest.reject(new Error("temporary network failure"));
    await tick(); await tick(); assert.equal(mutation.state.isPaused,true);
    networkRead = () => network.promise; coupleRead = () => couple.promise;
    appState("active"); await tick(); await tick();
    assert.equal(attempts,1,"focus must not wake the old write while the native network probe waits");
    network.resolve({ isConnected: true, isInternetReachable: true }); await tick();
    assert.equal(checks,2,"a real background transition bypasses the same-foreground burst cooldown");
    assert.equal(attempts,1,"the write stays paused until couple validation completes");
    couple.resolve({ id: changedCouple ? "new" : "old", status: "active", members: [] });
    const result = await settled;
    if (changedCouple) { assert.match(result.error?.message ?? "",/partner değişti/); assert.equal(attempts,1); }
    else { assert.equal(result.value,"sent"); assert.equal(attempts,2); }
  } finally {
    network.resolve({ isConnected: true }); couple.resolve({ id: "old", status: "active", members: [] }); firstRequest.resolve("done");
    // Let a failing RED case complete its real retryer before removing the client.
    onlineManager.setOnline(true); focusManager.setFocused(true); await client.resumePausedMutations(); await work?.catch(() => {});
    cleanups.forEach((cleanup) => cleanup?.()); client.unmount(); client.clear();
  }
});
