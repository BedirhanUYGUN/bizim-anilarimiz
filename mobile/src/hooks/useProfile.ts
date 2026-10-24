import { usePrivateMutation } from "./usePrivateMutation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { qk } from "../lib/queryKeys";
import { assertPrivateCacheEpoch, getPrivateCacheEpoch, resetRelationshipCache } from "../lib/relationshipCache";
import type { Profile, ProfileUpdate } from "../types/api";

// ─── Me query ─────────────────────────────────────────────────────────────────

export function useMeQuery() {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.me(),
    queryFn: () => api.getMe(),
    enabled: status === "authenticated",
    staleTime: 60_000,
  });
}

// ─── Update profile mutation ──────────────────────────────────────────────────
// Optimistic: user sees instant name/avatar change without waiting for server.

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (data: ProfileUpdate) => api.updateMe(data),
    onMutate: async (data) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.me() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<Profile>(qk.me());
      if (previous) {
        const next: Profile = { ...previous, updated_at: new Date().toISOString() };
        if (data.full_name !== undefined) next.full_name = data.full_name;
        if (data.avatar_url !== undefined) next.avatar_url = data.avatar_url;
        if (data.timezone !== undefined && data.timezone !== null) next.timezone = data.timezone;
        if (data.notification_enabled != null) next.notification_enabled = data.notification_enabled;
        if (data.notify_nostalgia != null) next.notify_nostalgia = data.notify_nostalgia;
        if (data.notify_capsules != null) next.notify_capsules = data.notify_capsules;
        if (data.notify_memory_activity != null) next.notify_memory_activity = data.notify_memory_activity;
        if (data.notify_bucket_activity != null) next.notify_bucket_activity = data.notify_bucket_activity;
        queryClient.setQueryData<Profile>(qk.me(), next);
      }
      return { previous };
    },
    onError: (_err, _data, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.me(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.me() });
    },
  });
}

// ─── Update couple mutation (used in profile for relationship start date) ─────
// Not optimistic: couple data is shared between two users; server is source of truth.

export function useUpdateCouple() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (data: Parameters<typeof api.updateCouple>[0]) => api.updateCouple(data),
    onSuccess: (couple, patch) => {
      if (patch.status === "archived") return resetRelationshipCache(queryClient, null);
      queryClient.setQueryData(qk.couple(), couple);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.couple(), exact: true }),
        queryClient.invalidateQueries({ queryKey: qk.dashboard() }),
      ]);
    },
  }, { changesPrivateScope: true });
}
