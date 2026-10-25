import type { SpecialDateCategory } from "../types/api";

export type CountdownWidgetScope = {
  userId: string;
  coupleId: string;
  epoch: number;
  timeZone: string;
};

export type CountdownWidgetDashboard = {
  couple_id: string | null;
  next_countdowns: { next_occurrence_date?: string | null; category?: SpecialDateCategory; event_date?: string | null }[];
};

export type CountdownWidgetSnapshot = {
  version: 1;
  targetDate: string;
  timeZone: string;
  issuedAtMs: number;
  validUntilMs: number;
};

export type CountdownWidgetBridge = {
  beginSessionAsync(session: string): Promise<unknown>;
  clearAsync(session: string, generation: number): Promise<unknown>;
  updateAsync(session: string, generation: number, snapshot: string): Promise<boolean>;
  requestPinAsync(): Promise<boolean>;
};

type Dependencies = {
  native: CountdownWidgetBridge | null;
  preferences: {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<unknown>;
  };
  now?: () => number;
  sessionId?: string;
};

export type CountdownWidgetState = {
  available: boolean;
  enabled: boolean;
  ready: boolean;
  loading: boolean;
  scopeKey: string | null;
  hasSnapshot: boolean;
  error: string | null;
};

const DAY_MS = 86_400_000;
const SNAPSHOT_TTL_MS = DAY_MS;

function dateOrdinal(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1900 || year > 9999) return null;
  const stamp = Date.UTC(year, month - 1, day);
  const check = new Date(stamp);
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    ? stamp / DAY_MS : null;
}

/** Count local calendar dates, never elapsed 24-hour periods across DST. */
export function countdownDays(targetDate: string, timeZone: string, nowMs: number): number | null {
  const target = dateOrdinal(targetDate);
  if (target === null || !Number.isFinite(nowMs)) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(nowMs));
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
    const today = dateOrdinal(`${part("year")}-${part("month")}-${part("day")}`);
    return today === null ? null : target - today;
  } catch {
    return null;
  }
}

/** A native snapshot intentionally excludes titles, names and scope identifiers. */
export function buildCountdownSnapshot(
  dashboard: CountdownWidgetDashboard,
  scope: CountdownWidgetScope,
  nowMs: number,
): CountdownWidgetSnapshot | null {
  if (dashboard.couple_id !== scope.coupleId || !Array.isArray(dashboard.next_countdowns)) return null;
  const dates = dashboard.next_countdowns.flatMap((item) => {
    // One-time specials carry event_date; annual cards require the server's
    // explicit next recurrence. Invalid provided dates must not be masked.
    const value = item.next_occurrence_date ?? (item.category === "special" ? item.event_date : null);
    if (typeof value !== "string") return [];
    const days = countdownDays(value, scope.timeZone, nowMs);
    return days !== null && days >= 0 ? [value] : [];
  }).sort();
  if (!dates.length) return null;
  return { version: 1, targetDate: dates[0], timeZone: scope.timeZone,
    issuedAtMs: nowMs, validUntilMs: nowMs + SNAPSHOT_TTL_MS };
}

/** One identity boundary for preferences, async reads and native writes. */
export function createCountdownWidgetController(deps: Dependencies) {
  const native = deps.native;
  const now = deps.now ?? Date.now;
  const session = deps.sessionId ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const listeners = new Set<() => void>();
  let state: CountdownWidgetState = {
    available: native !== null, enabled: false, ready: false, loading: false,
    scopeKey: null, hasSnapshot: false, error: null,
  };
  let scope: CountdownWidgetScope | null = null;
  let generation = 0;
  let initialization: Promise<void> | null = null;
  let nativeQueue: Promise<unknown> = Promise.resolve();
  let preferenceQueue: Promise<unknown> = Promise.resolve();
  let hydration: Promise<void> = Promise.resolve();
  let lastFetchKey: string | null = null;
  let flight: { key: string; promise: Promise<void> } | null = null;
  let published: CountdownWidgetSnapshot | null = null;
  const scopeKey = (value: CountdownWidgetScope) => `${value.userId}:${value.coupleId}`;
  const preferenceKey = (value: CountdownWidgetScope) => `darling-countdown.opt-in.v1:${scopeKey(value)}`;

  function patch(next: Partial<CountdownWidgetState>) {
    const combined = { ...state, ...next };
    if (Object.keys(combined).every((key) => combined[key as keyof CountdownWidgetState] === state[key as keyof CountdownWidgetState])) return;
    state = combined;
    for (const listener of listeners) listener();
  }

  function initialize(): Promise<void> {
    if (!native) return Promise.resolve();
    if (!initialization) {
      initialization = Promise.resolve().then(async () => {
        const accepted = await native.beginSessionAsync(session);
        if (accepted === false) throw new Error("Widget oturumu başlatılamadı.");
      }).catch((error) => {
        initialization = null;
        throw error;
      });
    }
    return initialization;
  }

  function clearNative(current: number): Promise<void> {
    published = null;
    patch({ hasSnapshot: false });
    // A privacy clear bypasses a slow old update. The native generation gate
    // rejects that old update if its worker reaches the commit after this clear.
    const clear = initialize().then(async () => {
      const accepted = await native?.clearAsync(session, current);
      if (accepted === false) throw new Error("Widget temizlenemedi.");
    }).catch((error) => {
      if (current === generation) patch({ enabled: false, error: "Widget temizlenemedi. Tekrar dene." });
      throw error;
    });
    nativeQueue = clear.catch(() => undefined);
    return clear;
  }

  function resetForPrivateBoundary(): void {
    const current = ++generation;
    scope = null;
    lastFetchKey = null;
    flight = null;
    patch({ enabled: false, ready: false, loading: false, scopeKey: null, error: null });
    void clearNative(current).catch(() => {
      if (current === generation) patch({ error: "Widget temizlenemedi. Uygulamayı yeniden aç." });
    });
  }

  function setScope(next: CountdownWidgetScope | null): Promise<void> {
    if (!native) return Promise.resolve();
    if (!next) {
      resetForPrivateBoundary();
      return nativeQueue.then(() => undefined);
    }
    if (scope && scopeKey(scope) === scopeKey(next) && scope.epoch === next.epoch && scope.timeZone === next.timeZone) {
      return hydration;
    }
    const current = ++generation;
    scope = { ...next };
    lastFetchKey = null;
    flight = null;
    patch({ enabled: false, ready: false, loading: true, scopeKey: scopeKey(next), error: null });
    hydration = clearNative(current).then(async () => {
      if (current !== generation) return;
      const raw = await deps.preferences.getItem(preferenceKey(next));
      if (current !== generation) return;
      patch({ enabled: raw === "true", ready: true, loading: false });
    }).catch(() => {
      if (current === generation) patch({ enabled: false, ready: false, loading: false, error: "Widget tercihi okunamadı." });
    });
    return hydration;
  }

  async function setEnabled(enabled: boolean): Promise<void> {
    if (!native || !scope || !state.ready) return;
    const current = ++generation;
    const captured = scope;
    patch({ enabled: false, loading: true, error: null });
    try {
      await clearNative(current);
    } catch {
      if (current === generation) patch({ enabled: false, loading: false, error: "Widget temizlenemedi. Tekrar dene." });
      return;
    }
    if (current !== generation) return;
    preferenceQueue = preferenceQueue.catch(() => undefined).then(() => deps.preferences.setItem(preferenceKey(captured), String(enabled)));
    try {
      await preferenceQueue;
      if (current === generation) patch({ enabled, loading: false });
    } catch {
      if (current === generation) patch({ enabled: false, loading: false, error: "Widget tercihi kaydedilemedi." });
    }
  }

  async function publish(dashboard: CountdownWidgetDashboard): Promise<void> {
    if (!native || !scope || !state.enabled || !state.ready) return;
    const snapshot = buildCountdownSnapshot(dashboard, scope, now());
    if (!snapshot) {
      if (published) await clearNative(++generation).catch(() => undefined);
      return;
    }
    if (published?.targetDate === snapshot.targetDate && published.timeZone === snapshot.timeZone &&
        published.validUntilMs - now() > SNAPSHOT_TTL_MS / 2) return;
    const current = ++generation;
    const operation = nativeQueue.catch(() => undefined).then(async () => {
      if (current !== generation || !state.enabled) return;
      const accepted = await native.updateAsync(session, current, JSON.stringify(snapshot));
      if (current !== generation) return;
      if (accepted) { published = snapshot; patch({ hasSnapshot: true, error: null }); }
      else { published = null; patch({ hasSnapshot: false, error: "Widget güncellenemedi." }); }
    });
    nativeQueue = operation.catch(() => undefined);
    await operation.catch(() => { if (current === generation) patch({ error: "Widget güncellenemedi." }); });
  }

  async function refreshDashboard(
    cached: CountdownWidgetDashboard | null | undefined,
    fetch?: () => Promise<CountdownWidgetDashboard>,
    foregroundCycle = 0,
  ): Promise<void> {
    if (!native || !scope || !state.enabled || !state.ready) return;
    if (cached?.couple_id === scope.coupleId) { await publish(cached); return; }
    if (!fetch) return;
    const key = `${scopeKey(scope)}:${scope.epoch}:${foregroundCycle}`;
    if (flight?.key === key) return flight.promise;
    if (lastFetchKey === key) return;
    lastFetchKey = key;
    const current = generation;
    const active = { key, promise: Promise.resolve() };
    active.promise = Promise.resolve().then(fetch).then(async (data) => {
      if (current === generation) await publish(data);
    }).catch(() => undefined).finally(() => { if (flight === active) flight = null; });
    flight = active;
    return active.promise;
  }

  return {
    initialize, setScope, setEnabled, resetForPrivateBoundary, refreshDashboard,
    getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async reloadPreference() {
      const captured = scope;
      if (captured) { scope = null; await setScope(captured); }
    },
    async requestPin() {
      if (!native || !state.enabled || !state.ready) return false;
      try { return await native.requestPinAsync(); } catch { return false; }
    },
  };
}
