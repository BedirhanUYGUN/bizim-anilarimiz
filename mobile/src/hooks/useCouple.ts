import { usePrivateMutation } from "./usePrivateMutation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { qk } from "../lib/queryKeys";
import { resetRelationshipCache } from "../lib/relationshipCache";
import type { Couple, PairInviteCreate, RestorableCouple } from "../types/api";

// ─── Couple query ─────────────────────────────────────────────────────────────

export function useCoupleQuery() {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.couple(),
    queryFn: () => api.getOptionalCouple(),
    // This read verifies the boundary that opens the private-query gate. An
    // earlier observer must not leave its shared retryer waiting on that gate.
    networkMode: "always",
    enabled: status === "authenticated",
    staleTime: 60_000,
  });
}

// ─── Create invite mutation ───────────────────────────────────────────────────
// No optimistic update: result is a server-generated code; nothing to prefill.

export function useCreateInvite() {
  return usePrivateMutation({
    mutationFn: (payload: PairInviteCreate) => api.createInvite(payload),
  });
}

// ─── Redeem invite mutation ───────────────────────────────────────────────────
// Not optimistic: server determines the new couple state.
// On success: discard the previous relationship and await active fresh queries.

export function useRedeemInvite() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (code: string) => api.redeemInvite(code),
    onSuccess: (couple: Couple) => resetRelationshipCache(queryClient, couple),
  }, { changesPrivateScope: true });
}

// ─── Recover invite mutation ──────────────────────────────────────────────────
// No optimistic update: one-shot lookup returning a code string.

export function useRecoverInvite() {
  return usePrivateMutation({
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
// The server response becomes the new boundary; old cached media is discarded.

export function useRestoreCouple() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: () => api.restoreCouple(),
    onSuccess: (couple: Couple) => resetRelationshipCache(queryClient, couple),
  }, { changesPrivateScope: true });
}
