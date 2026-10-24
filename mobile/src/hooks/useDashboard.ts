import { usePrivateMutation } from "./usePrivateMutation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { qk } from "../lib/queryKeys";
import type { NudgeResponse } from "../types/api";

// ─── Dashboard query ──────────────────────────────────────────────────────────

export function useDashboardQuery() {
  const { status } = useAuth();
  return useQuery({
    queryKey: qk.dashboard(),
    queryFn: () => api.getDashboard(),
    enabled: status === "authenticated",
    staleTime: 0,
  });
}

// ─── Send nudge mutation ──────────────────────────────────────────────────────
// Not optimistic: nudge is a server-side push notification to partner.
// On success: invalidate dashboard so notification list refreshes.

export function useSendNudge() {
  const queryClient = useQueryClient();
  return usePrivateMutation({
    mutationFn: (): Promise<NudgeResponse> => api.sendNudge(),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.dashboard() });
    },
  });
}
