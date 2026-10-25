import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import * as Network from "expo-network";
import { focusManager, onlineManager, useQueryClient } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { qk } from "../lib/queryKeys";
import { createPrivateRefreshCoordinator } from "../lib/relationshipCache";

type Reason = "resume" | "foreground" | "reconnect" | "notification" | "manual";
const isOnline = (state: Network.NetworkState) => state.isConnected !== false && state.isInternetReachable !== false;

/** Installed once under AuthProvider. No polling; refresh at meaningful native events. */
export function usePrivateQueryLifecycle() {
  const client = useQueryClient();
  const { session, status } = useAuth();
  const identity = status === "authenticated" || status === "refreshing" ? session?.user.id ?? null : null;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const mounted = useRef(true);
  const connected = useRef(true);
  const networkRevision = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const coordinator = useRef<ReturnType<typeof createPrivateRefreshCoordinator> | null>(null);
  if (!coordinator.current) {
    coordinator.current = createPrivateRefreshCoordinator(client, {
      getUserId: () => identityRef.current,
      beforeBoundary: () => onlineManager.setOnline(false),
      refetchCouple: () => client.fetchQuery({
        queryKey: qk.couple(), queryFn: () => api.getOptionalCouple(),
        staleTime: 0, networkMode: "always", retry: false,
      }),
      onBoundaryReady: () => {
        if (!mounted.current || !connected.current) return false;
        onlineManager.setOnline(true);
        setError(null);
        return true;
      },
      onError: () => {
        if (mounted.current) setError("Veriler güncellenemedi. Bağlantını kontrol edip tekrar deneyebilirsin.");
      },
    });
  }

  const refresh = useCallback(async (reason: Reason = "manual") => {
    if (reason === "manual" || reason === "resume" || reason === "foreground") {
      const revision = networkRevision.current;
      try {
        const state = await Network.getNetworkStateAsync();
        if (revision === networkRevision.current) connected.current = isOnline(state);
      } catch { /* API connectivity remains the final check. */ }
    }
    if (!mounted.current) return false;
    if (!connected.current) {
      onlineManager.setOnline(false);
      setError("Çevrimdışısın. Son görüntülenen içerikler gösteriliyor.");
      return false;
    }
    // Paused private writes must wait until the relationship boundary is verified.
    try {
      const ready = await coordinator.current!(reason);
      if (mounted.current && ready) setError(null);
      return ready;
    } catch {
      if (mounted.current) setError("Veriler güncellenemedi. Bağlantını kontrol edip tekrar deneyebilirsin.");
      return false;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const applyNetwork = (state: Network.NetworkState) => {
      const previous = connected.current;
      connected.current = isOnline(state);
      if (!connected.current) {
        onlineManager.setOnline(false);
        setError("Çevrimdışısın. Son görüntülenen içerikler gösteriliyor.");
      } else if (!previous) void refresh("reconnect");
    };
    const initialRevision = networkRevision.current;
    const network = Network.addNetworkStateListener((state) => { networkRevision.current++; applyNetwork(state); });
    void Network.getNetworkStateAsync().then((state) => {
      if (mounted.current && initialRevision === networkRevision.current) applyNetwork(state);
    }).catch(() => {});
    let previousAppState = AppState.currentState;
    // focus=true can synchronously wake a real retryer, before an awaited probe.
    if (identityRef.current) onlineManager.setOnline(false);
    focusManager.setFocused(previousAppState === "active");
    const appState = AppState.addEventListener("change", (next) => {
      if (next === previousAppState) return;
      previousAppState = next;
      onlineManager.setOnline(false);
      focusManager.setFocused(next === "active");
      // A real foreground transition must verify again even inside the burst cooldown.
      if (next === "active") void refresh("foreground");
    });
    return () => { mounted.current = false; network.remove(); appState.remove(); };
  }, [refresh]);

  useEffect(() => {
    if (identity) { onlineManager.setOnline(false); void refresh("resume"); }
  }, [identity, refresh]);
  return { refresh, error };
}
