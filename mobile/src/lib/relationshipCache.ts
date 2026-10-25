import type { QueryClient } from "@tanstack/react-query";

import type { Couple } from "../types/api";
import { resetFeedFilters } from "../state/feedFilters";

const privateRoots = new Set([
  "memories", "bucket-list", "future-capsules", "special-dates",
  "dashboard", "me", "couple",
]);

let privateCacheEpoch = 0;
const privateBoundaryListeners = new Set<() => void>();
export function subscribePrivateCacheEpoch(listener: () => void): () => void {
  privateBoundaryListeners.add(listener);
  return () => { privateBoundaryListeners.delete(listener); };
}
function advancePrivateEpoch() {
  privateCacheEpoch += 1;
  for (const listener of privateBoundaryListeners) {
    // An optional native adapter must never block the cache privacy boundary.
    try { listener(); } catch { /* Each adapter owns its own error reporting. */ }
  }
}
const acceptedCoupleIds = new WeakMap<QueryClient, string | null>();

export function getPrivateCacheEpoch(): number {
  return privateCacheEpoch;
}

export function assertPrivateCacheEpoch(epoch: number): void {
  if (epoch !== privateCacheEpoch) throw new Error("İşlem sırasında hesap veya partner değişti.");
}

/** A partner can change the relationship from another device between refetches. */
export function reconcileRelationshipCache(client: QueryClient, couple: Couple | null): void {
  const coupleId = couple?.id ?? null;
  if (acceptedCoupleIds.has(client) && acceptedCoupleIds.get(client) !== coupleId) {
    void resetRelationshipCache(client, couple);
  } else {
    // The first response establishes this session's scope without erasing drafts.
    acceptedCoupleIds.set(client, coupleId);
  }
}

/** Replace the relationship boundary before any active screen fetches again. */
export function resetRelationshipCache(client: QueryClient, couple: Couple | null): Promise<void> {
  advancePrivateEpoch();
  acceptedCoupleIds.set(client, couple?.id ?? null);
  resetFeedFilters();
  // Invalidation keeps old data visible. Reset also cancels the previous retryer,
  // so even a transport that does not consume AbortSignal cannot write it back.
  void client.cancelQueries({ queryKey: ["couple"], exact: true });
  client.setQueryData(["couple"], couple);
  return client.resetQueries({
    predicate: (query) =>
      privateRoots.has(String(query.queryKey[0])) &&
      !(query.queryKey[0] === "couple" && query.queryKey.length === 1),
  });
}

/** Auth identity changes must clear observer results without starting requests. */
export function clearSessionCache(client: QueryClient): void {
  advancePrivateEpoch();
  acceptedCoupleIds.delete(client);
  resetFeedFilters();
  const queries = client.getQueryCache().findAll({
    predicate: (query) => privateRoots.has(String(query.queryKey[0])),
  });
  // clear/remove alone leaves mounted observers holding their previous result.
  // reset() notifies them synchronously and cancels late query completions.
  for (const query of queries) query.reset();
  client.removeQueries({ predicate: (query) => privateRoots.has(String(query.queryKey[0])) });
  client.getMutationCache().clear();
}

type RefreshReason = "resume" | "foreground" | "reconnect" | "notification" | "manual";
type RefreshDependencies = {
  getUserId: () => string | null;
  refetchCouple: () => Promise<unknown>;
  beforeBoundary?: () => void;
  onBoundaryReady?: () => boolean;
  onError?: (error: unknown) => void;
  now?: () => number;
};
const refreshCoordinators = new WeakMap<QueryClient, (reason?: RefreshReason) => Promise<boolean>>();

export function refreshPrivateData(client: QueryClient): Promise<boolean> {
  return refreshCoordinators.get(client)?.("manual") ?? Promise.resolve(false);
}

/** One boundary check per burst, before reconnect can resume private work. */
export function createPrivateRefreshCoordinator(client: QueryClient, deps: RefreshDependencies) {
  let flight: { userId: string; promise: Promise<boolean> } | null = null;
  let lastUserId: string | null = null;
  let lastFinished = -Infinity;
  const refresh = (reason: RefreshReason = "resume"): Promise<boolean> => {
    const userId = deps.getUserId();
    if (!userId) return Promise.resolve(deps.onBoundaryReady?.() ?? true);
    if (flight?.userId === userId) return flight.promise;
    const now = deps.now ?? Date.now;
    if (reason === "resume" && userId === lastUserId && now() - lastFinished < 5000) {
      return Promise.resolve(deps.onBoundaryReady?.() ?? true);
    }
    const current = { userId, promise: Promise.resolve(false) };
    current.promise = Promise.resolve().then(async () => {
      deps.beforeBoundary?.();
      await deps.refetchCouple();
      if (deps.getUserId() !== userId) return false;
      if (deps.onBoundaryReady && !deps.onBoundaryReady()) return false;
      await client.invalidateQueries({
        predicate: (query) => privateRoots.has(String(query.queryKey[0])) &&
          !(query.queryKey[0] === "couple" && query.queryKey.length === 1) &&
          query.getObserversCount() > 0 && ((reason !== "resume" && reason !== "foreground") || query.isStale()),
        refetchType: "active",
      }, { cancelRefetch: false });
      if (deps.getUserId() !== userId) return false;
      lastUserId = userId;
      lastFinished = now();
      return true;
    }).catch((error) => {
      if (deps.getUserId() === userId) deps.onError?.(error);
      throw error;
    }).finally(() => { if (flight === current) flight = null; });
    flight = current;
    return current.promise;
  };
  refreshCoordinators.set(client, refresh);
  return refresh;
}
