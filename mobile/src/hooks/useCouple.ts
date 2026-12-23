import { usePrivateMutation } from "./usePrivateMutation";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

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

// ─── Resend verification mutation ─────────────────────────────────────────────
// Invite recovery needs a verified address; this sends the missing e-mail.

export function useResendVerification() {
  return usePrivateMutation({
    mutationFn: () => api.resendVerification(),
  });
}

// ─── Restorable couple query ──────────────────────────────────────────────────

export function useRestorableCouple(enabled = true) {
  const { status } = useAuth();
  return useQuery<RestorableCouple>({
    queryKey: qk.coupleRestorable(),
    queryFn: () => api.getRestorableCouple(),
    enabled: enabled && status === "authenticated",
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
    onError: () => refreshRestoreState(queryClient),
  }, { changesPrivateScope: true });
}

// ─── Restore request mutations ────────────────────────────────────────────────
// Not optimistic: the other person can answer, withdraw or re-pair at any time.
// A rejected action therefore also re-reads both the request and the couple.

function refreshRestoreState(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: qk.couple() });
}

function useRestoreRequestMutation<TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<RestorableCouple>,
) {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn,
    onSuccess: (restorable: RestorableCouple) => {
      // A read that started before this action must not bring the old state back.
      void queryClient.cancelQueries({ queryKey: qk.coupleRestorable() });
      queryClient.setQueryData(qk.coupleRestorable(), restorable);
    },
    onError: () => refreshRestoreState(queryClient),
  });
}

export function useCreateRestoreRequest() {
  return useRestoreRequestMutation(() => api.createRestoreRequest());
}

export function useDeclineRestoreRequest() {
  return useRestoreRequestMutation(
    (archivedCoupleId: RestorableCouple["archived_couple_id"]) => api.declineRestoreRequest(archivedCoupleId),
  );
}

export function useCancelRestoreRequest() {
  return useRestoreRequestMutation(() => api.cancelRestoreRequest());
}

/** Accepting reopens the couple, so it replaces the private scope like a restore. */
export function useAcceptRestoreRequest() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (archivedCoupleId: RestorableCouple["archived_couple_id"]) =>
      api.acceptRestoreRequest(archivedCoupleId),
    onSuccess: (couple: Couple) => resetRelationshipCache(queryClient, couple),
    onError: () => refreshRestoreState(queryClient),
  }, { changesPrivateScope: true });
}
