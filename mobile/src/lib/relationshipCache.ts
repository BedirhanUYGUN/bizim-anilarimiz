import type { QueryClient } from "@tanstack/react-query";

import type { Couple } from "../types/api";
import { resetFeedFilters } from "../state/feedFilters";

const privateRoots = new Set([
  "memories", "bucket-list", "future-capsules", "special-dates",
  "dashboard", "me", "couple",
]);

let privateCacheEpoch = 0;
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
  privateCacheEpoch += 1;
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
  privateCacheEpoch += 1;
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
