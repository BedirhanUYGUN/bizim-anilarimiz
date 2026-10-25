type Removable = { remove: () => void };
type Player = { pause: () => void };
/** Stop private playback when its screen loses focus or the app backgrounds. */
export function bindVideoLifecycle(player: Player, subscribe: (listener: (state: string) => void) => Removable) {
  const subscription = subscribe((state) => { if (state !== "active") player.pause(); });
  return () => {
    subscription.remove();
    // useVideoPlayer may have already released its shared native object.
    try { player.pause(); } catch { /* Released players are already stopped. */ }
  };
}
