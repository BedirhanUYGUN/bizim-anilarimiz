import { useEffect, useState } from "react";

/**
 * M-024: Feed search/filter state'i tab değişiminde kaybolmasın diye
 * modul-scoped basit bir store. Zustand bağımlılığı eklemeden React'ın
 * useSyncExternalStore semantiğini hafif bir kopya ile sağlıyor.
 *
 * Session boyunca yaşar (uygulama açık kaldıkça). Soğuk başlangıçta sıfırlanır
 * — kalıcı persistence istenmiyor; kullanıcı yeni oturumda temiz state ister.
 */

export type MediaFilter = "all" | "photo" | "video" | "note";

type FeedFilterState = {
  searchText: string;
  mediaFilter: MediaFilter;
};

const initialState: FeedFilterState = {
  searchText: "",
  mediaFilter: "all",
};

let currentState: FeedFilterState = initialState;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function setFeedSearchText(value: string): void {
  if (currentState.searchText === value) return;
  currentState = { ...currentState, searchText: value };
  notify();
}

export function setFeedMediaFilter(value: MediaFilter): void {
  if (currentState.mediaFilter === value) return;
  currentState = { ...currentState, mediaFilter: value };
  notify();
}

export function resetFeedFilters(): void {
  if (currentState === initialState) return;
  currentState = initialState;
  notify();
}

export function useFeedFilters(): FeedFilterState {
  const [snapshot, setSnapshot] = useState(currentState);
  useEffect(() => {
    const listener = () => setSnapshot(currentState);
    listeners.add(listener);
    // Mount sırasında store değişmiş olabilir — senkronize et.
    if (snapshot !== currentState) {
      setSnapshot(currentState);
    }
    return () => {
      listeners.delete(listener);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return snapshot;
}
