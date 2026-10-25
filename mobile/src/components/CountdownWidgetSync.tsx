import { useEffect, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { countdownWidget, countdownWidgetTimeZone } from "../lib/countdownWidgetNative";
import { qk } from "../lib/queryKeys";
import { getPrivateCacheEpoch, subscribePrivateCacheEpoch } from "../lib/relationshipCache";
import type { Couple, Dashboard, Profile } from "../types/api";

/** Observe existing cache only; no query observer or timer is created while disabled. */
export function CountdownWidgetSync() {
  const { status, session } = useAuth();
  const client = useQueryClient();
  const state = useSyncExternalStore(countdownWidget.subscribe, countdownWidget.getState, countdownWidget.getState);
  const auth = useRef({ status, userId: session?.user.id ?? null });
  auth.current = { status, userId: session?.user.id ?? null };
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    if (!countdownWidget.getState().available) return;
    let alive = true;
    let cycle = 0;
    let boundary: { query: object | undefined; updates: number } | null = null;
    const coupleQuery = () => client.getQueryCache().find({ queryKey: qk.couple(), exact: true });

    async function synchronize() {
      if (!alive || AppState.currentState !== "active") return;
      const userId = auth.current.userId;
      if (auth.current.status !== "authenticated" || !userId) {
        if (countdownWidget.getState().scopeKey) countdownWidget.resetForPrivateBoundary();
        return;
      }
      const query = coupleQuery();
      if (query?.state.status !== "success") return;
      // An epoch event is published before old queries are reset. Do not turn
      // the old successful cache into a new native snapshot during that window.
      if (boundary && query === boundary.query && query.state.dataUpdateCount <= boundary.updates) return;
      boundary = null;
      const couple = client.getQueryData<Couple | null>(qk.couple());
      if (!couple || couple.status !== "active") {
        if (countdownWidget.getState().scopeKey) countdownWidget.resetForPrivateBoundary();
        return;
      }
      const epoch = getPrivateCacheEpoch();
      const profile = client.getQueryData<Profile>(qk.me());
      await countdownWidget.setScope({ userId, coupleId: couple.id, epoch, timeZone: countdownWidgetTimeZone(profile?.timezone) });
      if (!alive || auth.current.userId !== userId || auth.current.status !== "authenticated" || getPrivateCacheEpoch() !== epoch) return;
      await countdownWidget.refreshDashboard(
        client.getQueryData<Dashboard>(qk.dashboard()),
        () => client.fetchQuery({ queryKey: qk.dashboard(), queryFn: () => api.getDashboard(), staleTime: 0 }),
        cycle,
      );
    }

    refresh.current = () => { void synchronize(); };
    const unsubscribeEpoch = subscribePrivateCacheEpoch(() => {
      const query = coupleQuery();
      boundary = { query, updates: query?.state.dataUpdateCount ?? 0 };
      countdownWidget.resetForPrivateBoundary();
    });
    const unsubscribeCache = client.getQueryCache().subscribe((event) => {
      if (event.type !== "updated") return;
      const root = event.query.queryKey[0];
      if (root === "couple" || root === "dashboard" || root === "me") void synchronize();
    });
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") { cycle += 1; void synchronize(); }
    });
    void countdownWidget.initialize().then(synchronize, synchronize);
    return () => {
      alive = false;
      refresh.current = () => {};
      unsubscribeEpoch();
      unsubscribeCache();
      appState.remove();
      countdownWidget.resetForPrivateBoundary();
    };
  }, [client]);

  useEffect(() => { refresh.current(); }, [status, session?.user.id, state.enabled, state.ready, state.scopeKey]);
  return null;
}
