import type { MemoryListFilters } from "../types/api";

export function normalizeMemoryListFilters(filters?: MemoryListFilters): MemoryListFilters {
  const q = filters?.q?.trim();
  return { ...(q ? { q } : {}), ...(filters?.media_type ? { media_type: filters.media_type } : {}) };
}

export const qk = {
  me: () => ["me"] as const,
  couple: () => ["couple"] as const,
  coupleRestorable: () => ["couple", "restorable"] as const,
  bucketList: () => ["bucket-list"] as const,
  // memories list (root invalidation key — also covers detail and map children)
  memories: () => ["memories"] as const,
  memoriesList: (filters?: MemoryListFilters) => {
    const normalized = normalizeMemoryListFilters(filters);
    return normalized.q || normalized.media_type
      ? ["memories", normalized] as const : ["memories"] as const;
  },
  // M-002: Proof-eligible (fotoğraflı) anılar — bucket completion sheet özelinde
  // ayrı cache entry. Aynı endpoint'ten gelir ama farklı select uygulandığı için
  // ana liste ile cache paylaşmamalı (yoksa feed yanlış filtreli görünür).
  memoriesProofEligible: () => ["memories", "proof-eligible"] as const,
  // individual memory detail
  memoryDetail: (id: string) => ["memories", { id }] as const,
  // map points endpoint — separate cache entry from the list
  memoriesMap: () => ["memories", "map"] as const,
  // comments for a specific memory
  memoryComments: (id: string) => ["memories", { id }, "comments"] as const,
  dashboard: () => ["dashboard"] as const,
  capsules: () => ["future-capsules"] as const,
  specialDates: () => ["special-dates"] as const,
};
