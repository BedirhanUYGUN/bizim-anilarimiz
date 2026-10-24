import { assertPrivateCacheEpoch, getPrivateCacheEpoch } from "../lib/relationshipCache";
import { usePrivateMutation } from "./usePrivateMutation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { qk } from "../lib/queryKeys";
import type { SpecialDate, SpecialDateCreate, SpecialDateUpdate } from "../types/api";

function optimisticId(): string {
  // base36 random + timestamp keeps IDs unique under any realistic burst
  return `optimistic-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ─── Special dates query ──────────────────────────────────────────────────────

export function useSpecialDatesQuery() {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.specialDates(),
    queryFn: () => api.listSpecialDatesPaged(200, 0),
    enabled: status === "authenticated",
    staleTime: 60_000,
  });
}

// ─── Create mutation (optimistic: append placeholder) ────────────────────────

export function useCreateSpecialDate() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (data: SpecialDateCreate) => api.createSpecialDate(data),
    onMutate: async (data) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.specialDates() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<SpecialDate[]>(qk.specialDates());
      const optimistic: SpecialDate = {
        id: optimisticId(),
        title: data.title,
        event_date: data.event_date,
        category: data.category ?? "special",
        created_at: new Date().toISOString(),
      };
      queryClient.setQueryData<SpecialDate[]>(
        qk.specialDates(),
        (old) => [...(old ?? []), optimistic],
      );
      return { previous };
    },
    onError: (_err, _data, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.specialDates(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.specialDates() });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard() });
    },
  });
}

// ─── Update mutation (optimistic: merge changes) ──────────────────────────────

export function useUpdateSpecialDate() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: ({ id, data }: { id: string; data: SpecialDateUpdate }) =>
      api.updateSpecialDate(id, data),
    onMutate: async ({ id, data }) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.specialDates() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<SpecialDate[]>(qk.specialDates());
      queryClient.setQueryData<SpecialDate[]>(qk.specialDates(), (old) =>
        (old ?? []).map((sd) =>
          sd.id === id ? { ...sd, ...data } : sd,
        ),
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.specialDates(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.specialDates() });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard() });
    },
  });
}

// ─── Delete mutation (optimistic: remove from list) ───────────────────────────

export function useDeleteSpecialDate() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (id: string) => api.deleteSpecialDate(id),
    onMutate: async (id) => {
      const scopeEpoch = getPrivateCacheEpoch();
      await queryClient.cancelQueries({ queryKey: qk.specialDates() });
      assertPrivateCacheEpoch(scopeEpoch);
      const previous = queryClient.getQueryData<SpecialDate[]>(qk.specialDates());
      queryClient.setQueryData<SpecialDate[]>(
        qk.specialDates(),
        (old) => (old ?? []).filter((sd) => sd.id !== id),
      );
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(qk.specialDates(), ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.specialDates() });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard() });
    },
  });
}
