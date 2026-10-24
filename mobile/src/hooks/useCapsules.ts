import { assertPrivateCacheEpoch, getPrivateCacheEpoch } from "../lib/relationshipCache";
import { usePrivateMutation } from "./usePrivateMutation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { qk } from "../lib/queryKeys";
import type { CapsuleCreate, FutureCapsule, FutureCapsuleUpdate } from "../types/api";

function optimisticId(): string {
  // base36 random + timestamp keeps IDs unique under any realistic burst
  return `optimistic-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ─── Sort helper (shared between query + create mutation) ─────────────────────

function sortCapsules(capsules: FutureCapsule[]): FutureCapsule[] {
  const order: Record<string, number> = { available: 0, locked: 1, opened: 2 };
  return [...capsules].sort((a, b) => {
    const oa = order[a.status] ?? 1;
    const ob = order[b.status] ?? 1;
    if (oa !== ob) return oa - ob;
    if (a.status === "locked") return new Date(a.open_at).getTime() - new Date(b.open_at).getTime();
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

// ─── Capsules query ───────────────────────────────────────────────────────────

export function useCapsulesQuery() {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.capsules(),
    queryFn: () => api.listCapsulesPaged(200, 0),
    enabled: status === "authenticated",
    staleTime: 0,
    select: sortCapsules,
  });
}

// ─── Create capsule mutation ──────────────────────────────────────────────────
// Optimistic: append a placeholder row with status "locked". On settled:
// invalidate so the server-assigned id replaces the optimistic one.

export function useCreateCapsule() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  return usePrivateMutation({
    mutationFn: (data: CapsuleCreate) => api.createCapsule(data),
    onMutate: async (data) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.capsules() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<FutureCapsule[]>(qk.capsules());
      // open_at optimistic değeri yaklaşık; onSettled'de invalidate gerçek değerle düzeltir.
      const optimistic: FutureCapsule = {
        id: optimisticId(),
        title: data.title,
        open_at: new Date(data.open_at + "T00:00:00").toISOString(),
        status: "locked",
        media_path: data.media_path ?? null,
        payload: null,
        created_by_profile_id: session?.user.id ?? "",
        created_at: new Date().toISOString(),
      };
      queryClient.setQueryData<FutureCapsule[]>(
        qk.capsules(),
        (old) => sortCapsules([...(old ?? []), optimistic]),
      );
      return { previous };
    },
    onError: (_err, _data, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.capsules(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.capsules() });
    },
  });
}

// ─── Update capsule mutation ──────────────────────────────────────────────────
// Optimistic: merge patch fields into the cached capsule immediately.
// On 409 (not locked): skip optimistic, just invalidate and surface error.

export function useUpdateCapsule() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: ({ id, patch }: { id: string; patch: FutureCapsuleUpdate }) =>
      api.updateCapsule(id, patch),
    onMutate: async ({ id, patch }) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.capsules() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<FutureCapsule[]>(qk.capsules());
      queryClient.setQueryData<FutureCapsule[]>(qk.capsules(), (old) =>
        sortCapsules(
          (old ?? []).map((c) =>
            c.id === id ? { ...c, ...patch } : c,
          ),
        ),
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.capsules(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.capsules() });
    },
  });
}

// ─── Delete capsule mutation ──────────────────────────────────────────────────
// Optimistic: remove from list immediately.
// On 409 (not locked): rollback and surface error.

export function useDeleteCapsule() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (id: string) => api.deleteCapsule(id),
    onMutate: async (id) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.capsules() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<FutureCapsule[]>(qk.capsules());
      queryClient.setQueryData<FutureCapsule[]>(qk.capsules(), (old) =>
        sortCapsules((old ?? []).filter((c) => c.id !== id)),
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.capsules(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.capsules() });
    },
  });
}

// ─── Unlock capsule mutation ──────────────────────────────────────────────────
// Not optimistic: payload comes from server on unlock. Seed the cache from the
// response directly, then invalidate for good measure.

export function useUnlockCapsule() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (id: string) => api.unlockCapsule(id),
    onSuccess: (unlocked) => {
      queryClient.setQueryData<FutureCapsule[]>(qk.capsules(), (old) =>
        sortCapsules((old ?? []).map((c) => (c.id === unlocked.id ? unlocked : c))),
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.capsules() });
    },
  });
}
