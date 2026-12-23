import { assertPrivateCacheEpoch, getPrivateCacheEpoch } from "../lib/relationshipCache";
import { usePrivateMutation } from "./usePrivateMutation";
import { useInfiniteQuery,  useQuery, useQueryClient } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { qk } from "../lib/queryKeys";
import type { BucketItem, BucketItemCreate, BucketItemUpdate, Memory } from "../types/api";

const BUCKET_PAGE_SIZE = 50;
const PROOF_MEMORY_PAGE_SIZE = 100;

function optimisticId(): string {
  // base36 random + timestamp keeps IDs unique under any realistic burst
  return `optimistic-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ─── Flatten InfiniteData pages into a single array ──────────────────────────

function flattenPages(data: InfiniteData<BucketItem[]> | undefined): BucketItem[] {
  return data?.pages.flat() ?? [];
}

// ─── Optimistically update every page — map over items ───────────────────────

function mapItems(
  data: InfiniteData<BucketItem[]> | undefined,
  fn: (item: BucketItem) => BucketItem,
): InfiniteData<BucketItem[]> | undefined {
  if (!data) return data;
  return { ...data, pages: data.pages.map((page) => page.map(fn)) };
}

// ─── Bucket list query (paginated) ───────────────────────────────────────────

export function useBucketListQuery() {
  const { status } = useAuth();
  const query = useInfiniteQuery({
    queryKey: qk.bucketList(),
    queryFn: ({ pageParam }) =>
      api.listBucketItemsPaged(BUCKET_PAGE_SIZE, pageParam as number),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.length < BUCKET_PAGE_SIZE) return undefined;
      return allPages.flat().length;
    },
    enabled: status === "authenticated",
    staleTime: 0,
  });

  return {
    ...query,
    items: flattenPages(query.data),
  };
}

// ─── Proof memories query (on-demand, used inside completion sheet) ───────────
// M-002: Daha önce `qk.memories()` ile aynı queryKey'i paylaşıyordu; aynı
// queryKey + farklı `select` kombinasyonu React Query'de cache çakışmasına
// yol açıyor: completion sheet açıldığında bu hook'un staleTime'ı (30s)
// useMemoriesQuery'nin staleTime: 0 davranışını etkiliyor ve feed listesi
// kısaca "yalnız fotoğraflı" filtreli görünebiliyordu.
// Çözüm: ayrı queryKey ile bağımsız cache entry. Proof sheet tüm sayfaları
// dolaşır ki ilk 20 anının dışında kalan fotoğraflar da seçilebilsin.
async function listProofMemories(): Promise<Memory[]> {
  const proofMemories: Memory[] = [];
  let offset = 0;

  for (;;) {
    const page = await api.listMemoriesPaged(PROOF_MEMORY_PAGE_SIZE, offset);
    proofMemories.push(
      // Eski bağlantıdan kalan anı bu çiftin hedefine kanıt olamaz.
      ...page.filter((memory) => !memory.archived && memory.media.some((media) => media.media_type === "photo")),
    );
    if (page.length < PROOF_MEMORY_PAGE_SIZE) break;
    offset += page.length;
  }

  return proofMemories;
}

export function useProofMemoriesQuery(enabled: boolean) {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.memoriesProofEligible(),
    queryFn: listProofMemories,
    enabled: enabled && status === "authenticated",
    staleTime: 30_000,
  });
}

// ─── Create mutation ──────────────────────────────────────────────────────────

export function useCreateBucketItem() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (data: BucketItemCreate) => api.createBucketItem(data),
    onMutate: async (data) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.bucketList() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<InfiniteData<BucketItem[]>>(qk.bucketList());
      const optimistic: BucketItem = {
        id: optimisticId(),
        couple_id: "",
        created_by: "",
        status: "planned",
        proof_memory_id: null,
        completed_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...data,
      };
      queryClient.setQueryData<InfiniteData<BucketItem[]>>(qk.bucketList(), (old) => {
        if (!old) return old;
        const pages = [...old.pages];
        pages[pages.length - 1] = [...pages[pages.length - 1], optimistic];
        return { ...old, pages };
      });
      return { previous };
    },
    onError: (_err, _data, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.bucketList(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
    },
  });
}

// ─── Update mutation ──────────────────────────────────────────────────────────

export function useUpdateBucketItem() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: ({ id, data }: { id: string; data: BucketItemUpdate }) =>
      api.updateBucketItem(id, data),
    onMutate: async ({ id, data }) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.bucketList() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<InfiniteData<BucketItem[]>>(qk.bucketList());
      queryClient.setQueryData<InfiniteData<BucketItem[]>>(
        qk.bucketList(),
        (old) => mapItems(old, (item) =>
          item.id === id ? { ...item, ...data, updated_at: new Date().toISOString() } : item,
        ),
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.bucketList(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
    },
  });
}

// ─── Archive mutation (optimistic — status flip to archived) ─────────────────

export function useArchiveBucketItem() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (id: string) => api.archiveBucketItem(id),
    onMutate: async (id) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.bucketList() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<InfiniteData<BucketItem[]>>(qk.bucketList());
      queryClient.setQueryData<InfiniteData<BucketItem[]>>(
        qk.bucketList(),
        (old) => mapItems(old, (item) =>
          item.id === id ? { ...item, status: "archived", updated_at: new Date().toISOString() } : item,
        ),
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.bucketList(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
    },
  });
}

// ─── Unarchive mutation (optimistic — status flip back to planned) ────────────

export function useUnarchiveBucketItem() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (id: string) => api.unarchiveBucketItem(id),
    onMutate: async (id) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.bucketList() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<InfiniteData<BucketItem[]>>(qk.bucketList());
      queryClient.setQueryData<InfiniteData<BucketItem[]>>(
        qk.bucketList(),
        (old) => mapItems(old, (item) =>
          item.id === id ? { ...item, status: "planned", updated_at: new Date().toISOString() } : item,
        ),
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.bucketList(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
    },
  });
}

// ─── Uncomplete mutation (optimistic — status flip back to planned) ───────────

export function useUncompleteBucketItem() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (id: string) => api.uncompleteBucketItem(id),
    onMutate: async (id) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.bucketList() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<InfiniteData<BucketItem[]>>(qk.bucketList());
      queryClient.setQueryData<InfiniteData<BucketItem[]>>(
        qk.bucketList(),
        (old) => mapItems(old, (item) =>
          item.id === id
            ? {
                ...item,
                status: "planned",
                proof_memory_id: null,
                completed_at: null,
                updated_at: new Date().toISOString(),
              }
            : item,
        ),
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.bucketList(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
    },
  });
}

// ─── Delete mutation (optimistic — remove from list) ─────────────────────────

export function useDeleteBucketItem() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (id: string) => api.deleteBucketItem(id),
    onMutate: async (id) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.bucketList() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<InfiniteData<BucketItem[]>>(qk.bucketList());
      queryClient.setQueryData<InfiniteData<BucketItem[]>>(qk.bucketList(), (old) => {
        if (!old) return old;
        return { ...old, pages: old.pages.map((page) => page.filter((item) => item.id !== id)) };
      });
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.bucketList(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
    },
  });
}

// ─── Complete mutation (optimistic — status flip to completed) ────────────────

export function useCompleteBucketItem() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: ({ id, proofMemoryId }: { id: string; proofMemoryId: string }) =>
      api.completeBucketItem(id, proofMemoryId),
    onMutate: async ({ id, proofMemoryId }) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.bucketList() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<InfiniteData<BucketItem[]>>(qk.bucketList());
      queryClient.setQueryData<InfiniteData<BucketItem[]>>(
        qk.bucketList(),
        (old) => mapItems(old, (item) =>
          item.id === id
            ? {
                ...item,
                status: "completed",
                proof_memory_id: proofMemoryId,
                completed_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              }
            : item,
        ),
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.bucketList(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
    },
  });
}
