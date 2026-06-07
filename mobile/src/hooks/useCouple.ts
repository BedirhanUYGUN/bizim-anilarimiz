import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { qk } from "../lib/queryKeys";
import type { Couple, PairInviteCreate, RestorableCouple } from "../types/api";

// ─── Couple query ─────────────────────────────────────────────────────────────

export function useCoupleQuery() {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.couple(),
    queryFn: () => api.getOptionalCouple(),
    enabled: status === "authenticated",
    staleTime: 60_000,
  });
}

// ─── Create invite mutation ───────────────────────────────────────────────────
// No optimistic update: result is a server-generated code; nothing to prefill.

export function useCreateInvite() {
  return useMutation({
    mutationFn: (payload: PairInviteCreate) => api.createInvite(payload),
  });
}

// ─── Redeem invite mutation ───────────────────────────────────────────────────
// Not optimistic: server determines the new couple state.
// On success: invalidate couple (now exists) + bucket-list (gating changes).

export function useRedeemInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api.redeemInvite(code),
    onSuccess: (couple: Couple) => {
      // Seed the cache immediately so useCoupleQuery reflects the new couple.
      queryClient.setQueryData<Couple | null>(qk.couple(), couple);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.couple() });
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
    },
  });
}

// ─── Recover invite mutation ──────────────────────────────────────────────────
// No optimistic update: one-shot lookup returning a code string.

export function useRecoverInvite() {
  return useMutation({
    mutationFn: (email: string) => api.recoverInvite(email),
  });
}

// ─── Restorable couple query ──────────────────────────────────────────────────

export function useRestorableCouple() {
  const { status } = useAuth();
  return useQuery<RestorableCouple>({
    queryKey: qk.coupleRestorable(),
    queryFn: () => api.getRestorableCouple(),
    enabled: status === "authenticated",
    staleTime: 30_000,
  });
}

// ─── Restore couple mutation ──────────────────────────────────────────────────
// Not optimistic: server determines the restored couple state.
// On success: invalidate couple + restorable + all couple-gated data.

export function useRestoreCouple() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.restoreCouple(),
    onSuccess: (couple: Couple) => {
      queryClient.setQueryData<Couple | null>(qk.couple(), couple);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.couple() });
      void queryClient.invalidateQueries({ queryKey: qk.coupleRestorable() });
      void queryClient.invalidateQueries({ queryKey: qk.memories() });
      void queryClient.invalidateQueries({ queryKey: qk.bucketList() });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard() });
      void queryClient.invalidateQueries({ queryKey: qk.specialDates() });
      void queryClient.invalidateQueries({ queryKey: qk.capsules() });
    },
  });
}
