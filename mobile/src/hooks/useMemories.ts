import { assertPrivateCacheEpoch, getPrivateCacheEpoch } from "../lib/relationshipCache";
import { usePrivateMutation } from "./usePrivateMutation";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { normalizeMemoryListFilters, qk } from "../lib/queryKeys";
import type { Memory, MemoryComment, MemoryListFilters, MemoryMapPoint, MemoryUpdate } from "../types/api";

function optimisticId(): string {
  // base36 random + timestamp keeps IDs unique under any realistic burst
  return `optimistic-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ─── Memory list query (M-027: paginated infinite query) ─────────────────────
// Server sayfa boyutu maksimum 100; 20 hem ilk render hem prefetch için makul.
// SectionList `onEndReached` ile sonraki sayfaları çeker; pages.flat() ile UI
// için tek bir liste sunulur.

const MEMORIES_PAGE_SIZE = 20;

function flattenMemoryPages(
  data: InfiniteData<Memory[]> | undefined,
): Memory[] {
  return data?.pages.flat() ?? [];
}

export function useMemoriesQuery(filters?: MemoryListFilters) {
  const { status } = useAuth();
  const normalized = normalizeMemoryListFilters(filters);
  const query = useInfiniteQuery({
    queryKey: qk.memoriesList(normalized),
    queryFn: ({ pageParam }) =>
      api.listMemoriesPaged(MEMORIES_PAGE_SIZE, pageParam as number, normalized),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.length < MEMORIES_PAGE_SIZE) return undefined;
      return allPages.flat().length;
    },
    enabled: status === "authenticated",
    staleTime: 0,
  });

  return {
    ...query,
    // Geriye dönük uyumluluk: tüketicilerin çoğu `data` alanını dümdüz liste
    // beklediği için flat versiyonunu da hazır şekilde geçiriyoruz.
    memories: flattenMemoryPages(query.data),
  };
}

// ─── Memory map query ─────────────────────────────────────────────────────────

export function useMemoryMapQuery() {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.memoriesMap(),
    queryFn: () => api.getMemoryMap(),
    enabled: status === "authenticated",
    staleTime: 30_000,
  });
}

// ─── Memory detail query ──────────────────────────────────────────────────────

export function useMemoryDetailQuery(memoryId: string | undefined) {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.memoryDetail(memoryId ?? ""),
    queryFn: () => api.getMemory(memoryId!),
    enabled: status === "authenticated" && !!memoryId,
    staleTime: 0,
  });
}

// ─── Create memory mutation ───────────────────────────────────────────────────
// Not optimistic: upload + server-generated ID. Cannot predict the new row.
// On success: invalidate memories list AND map so both update.

export function useCreateMemory() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (payload: Parameters<typeof api.createMemory>[0]) =>
      api.createMemory(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.memories() });
      void queryClient.invalidateQueries({ queryKey: qk.memoriesMap() });
      // M-002: Proof-eligible cache ayrı entry — fotoğraflı yeni anı eklendi
      // mi diye refetch tetikle.
      void queryClient.invalidateQueries({ queryKey: qk.memoriesProofEligible() });
    },
  });
}

// ─── Delete memory mutation ───────────────────────────────────────────────────
// Optimistic: remove from list and map caches immediately, restore on error.

export function useDeleteMemory() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (id: string) => api.deleteMemory(id),
    onMutate: async (id) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.memories() });
      assertPrivateCacheEpoch(scopeEpoch);
      await queryClient.cancelQueries({ queryKey: qk.memoriesMap() });
      assertPrivateCacheEpoch(scopeEpoch);

      const previousLists = queryClient.getQueriesData<InfiniteData<Memory[]>>({ queryKey: qk.memories() })
        .flatMap(([key, value]) => value && Array.isArray(value.pages) ? [[key, value] as const] : []);
      const previousMap = queryClient.getQueryData<MemoryMapPoint[]>(qk.memoriesMap());

      queryClient.setQueriesData<InfiniteData<Memory[]>>({ queryKey: qk.memories() }, (old) => {
        if (!old || !Array.isArray(old.pages)) return old;
        return {
          ...old,
          pages: old.pages.map((page) => page.filter((m) => m.id !== id)),
        };
      });
      queryClient.setQueryData<MemoryMapPoint[]>(
        qk.memoriesMap(),
        (old) => Array.isArray(old) ? old.filter((p) => p.memory_id !== id) : old,
      );

      return { previousLists, previousMap };
    },
    onError: (_err, _id, ctx) => {
      for (const [key, previous] of ctx?.previousLists ?? []) queryClient.setQueryData(key, previous);
      if (ctx?.previousMap !== undefined) {
        queryClient.setQueryData(qk.memoriesMap(), ctx.previousMap);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.memories() });
      void queryClient.invalidateQueries({ queryKey: qk.memoriesMap() });
      // M-002: Silinen anı proof-eligible filtreden de düşmeli.
      void queryClient.invalidateQueries({ queryKey: qk.memoriesProofEligible() });
    },
  });
}

// ─── Update memory mutation ───────────────────────────────────────────────────
// Optimistic: merge patch fields into the detail cache immediately,
// rollback on error. List and map are only invalidated (position/sort may shift).

export function useUpdateMemory(memoryId: string | undefined) {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (patch: MemoryUpdate) => api.updateMemory(memoryId!, patch),
    onMutate: async (patch) => {
      const scopeEpoch = getPrivateCacheEpoch();
      if (!memoryId) return;
      await queryClient.cancelQueries({ queryKey: qk.memoryDetail(memoryId) });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<Memory>(qk.memoryDetail(memoryId));
      if (previous) {
        queryClient.setQueryData<Memory>(qk.memoryDetail(memoryId), {
          ...previous,
          ...(patch.text !== undefined ? { text: patch.text } : {}),
          ...(patch.happened_at !== undefined ? { happened_at: patch.happened_at } : {}),
          ...(patch.latitude !== undefined ? { latitude: patch.latitude } : {}),
          ...(patch.longitude !== undefined ? { longitude: patch.longitude } : {}),
        });
      }
      return { previous };
    },
    onError: (_err, _patch, ctx) => {
      if (ctx?.previous !== undefined && memoryId) {
        queryClient.setQueryData(qk.memoryDetail(memoryId), ctx.previous);
      }
    },
    onSuccess: (updated) => {
      if (memoryId) {
        queryClient.setQueryData<Memory>(qk.memoryDetail(memoryId), updated);
      }
    },
    onSettled: () => {
      if (memoryId) {
        void queryClient.invalidateQueries({ queryKey: qk.memoryDetail(memoryId) });
      }
      void queryClient.invalidateQueries({ queryKey: qk.memories() });
      void queryClient.invalidateQueries({ queryKey: qk.memoriesMap() });
      // M-002: text/date/lat/lng update proof filter sonucunu değiştirmez ama
      // tutarlılık için yine de invalidate — ucuz operasyon.
      void queryClient.invalidateQueries({ queryKey: qk.memoriesProofEligible() });
    },
  });
}

// ─── Add comment mutation ─────────────────────────────────────────────────────
// Optimistic: append to the in-cache memory's comments array, rollback on error.

export function useAddComment(memoryId: string | undefined) {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  return usePrivateMutation({
    mutationFn: (body: string) => api.addComment(memoryId!, body),
    onMutate: async (body) => {
      const scopeEpoch = getPrivateCacheEpoch();
      if (!memoryId) return;
      await queryClient.cancelQueries({ queryKey: qk.memoryDetail(memoryId) });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<Memory>(qk.memoryDetail(memoryId));
      if (previous) {
        const optimisticComment: MemoryComment = {
          id: optimisticId(),
          memory_id: memoryId,
          // M-037: optimistic comment'i gerçek author_id ile yaz; aksi halde
          // UI "kendi yorumum mu?" kontrolünde (isAuthor karşılaştırması)
          // hatalı negatif sonuç verir ve onSettled invalidate'i gelene kadar
          // yorum yabancı gibi görünür.
          author_id: session?.user?.id ?? "",
          body,
          created_at: new Date().toISOString(),
        };
        queryClient.setQueryData<Memory>(qk.memoryDetail(memoryId), {
          ...previous,
          comments: [...previous.comments, optimisticComment],
        });
      }
      return { previous };
    },
    onError: (_err, _body, ctx) => {
      if (ctx?.previous !== undefined && memoryId) {
        queryClient.setQueryData(qk.memoryDetail(memoryId), ctx.previous);
      }
    },
    onSettled: () => {
      if (memoryId) {
        void queryClient.invalidateQueries({ queryKey: qk.memoryDetail(memoryId) });
      }
    },
  });
}

// ─── Add media (optimistic: replace memory from server response) ──────────────
// Not optimistic in the classic sense — the server returns the updated Memory,
// so we seed the cache directly from the response.

type AddMediaInput = Parameters<typeof api.addMemoryMedia>[1];
type AddMediaPayload = AddMediaInput | {
  memoryId?: string;
  media: AddMediaInput;
  clientOperationId?: string;
};

export function useAddMemoryMedia(memoryId?: string) {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (payload: AddMediaPayload) => {
      const targetId = Array.isArray(payload) ? memoryId : payload.memoryId ?? memoryId;
      if (!targetId) throw new Error("Anı bulunamadı.");
      return api.addMemoryMedia(
        targetId,
        Array.isArray(payload) ? payload : payload.media,
        Array.isArray(payload) ? undefined : payload.clientOperationId,
      );
    },
    onSuccess: (updatedMemory) => {
      queryClient.setQueryData<Memory>(qk.memoryDetail(updatedMemory.id), updatedMemory);
    },
    onSettled: (_data, _error, payload) => {
      const targetId = Array.isArray(payload) ? memoryId : payload.memoryId ?? memoryId;
      if (targetId) {
        void queryClient.invalidateQueries({ queryKey: qk.memoryDetail(targetId) });
      }
      // M-002: Fotoğraf eklendiyse anı proof-eligible olabilir, listeyi yenile.
      void queryClient.invalidateQueries({ queryKey: qk.memories() });
      void queryClient.invalidateQueries({ queryKey: qk.memoriesProofEligible() });
    },
  });
}

// ─── Delete comment (optimistic: remove from comments array) ─────────────────

export function useDeleteMemoryComment(memoryId: string | undefined) {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (commentId: string) => api.deleteMemoryComment(memoryId!, commentId),
    onMutate: async (commentId) => {
      const scopeEpoch = getPrivateCacheEpoch();
      if (!memoryId) return;
      await queryClient.cancelQueries({ queryKey: qk.memoryDetail(memoryId) });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<Memory>(qk.memoryDetail(memoryId));
      if (previous) {
        queryClient.setQueryData<Memory>(qk.memoryDetail(memoryId), {
          ...previous,
          comments: previous.comments.filter((c) => c.id !== commentId),
        });
      }
      return { previous };
    },
    onError: (_err, _commentId, ctx) => {
      if (ctx?.previous !== undefined && memoryId) {
        queryClient.setQueryData(qk.memoryDetail(memoryId), ctx.previous);
      }
    },
    onSettled: () => {
      if (memoryId) {
        void queryClient.invalidateQueries({ queryKey: qk.memoryDetail(memoryId) });
      }
    },
  });
}

// ─── Delete media (optimistic: remove from media array) ──────────────────────

export function useDeleteMemoryMedia(memoryId: string | undefined) {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (mediaId: string) => api.deleteMemoryMedia(memoryId!, mediaId),
    onMutate: async (mediaId) => {
      const scopeEpoch = getPrivateCacheEpoch();
      if (!memoryId) return;
      await queryClient.cancelQueries({ queryKey: qk.memoryDetail(memoryId) });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<Memory>(qk.memoryDetail(memoryId));
      if (previous) {
        queryClient.setQueryData<Memory>(qk.memoryDetail(memoryId), {
          ...previous,
          media: previous.media.filter((m) => m.id !== mediaId),
        });
      }
      return { previous };
    },
    onError: (_err, _mediaId, ctx) => {
      if (ctx?.previous !== undefined && memoryId) {
        queryClient.setQueryData(qk.memoryDetail(memoryId), ctx.previous);
      }
    },
    onSettled: () => {
      if (memoryId) {
        void queryClient.invalidateQueries({ queryKey: qk.memoryDetail(memoryId) });
      }
      // M-002: Son fotoğraf silindiyse anı proof-eligible filtresinden düşer.
      void queryClient.invalidateQueries({ queryKey: qk.memories() });
      void queryClient.invalidateQueries({ queryKey: qk.memoriesProofEligible() });
    },
  });
}
