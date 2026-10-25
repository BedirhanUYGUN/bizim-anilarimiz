import { secureStorage } from "./secureStorage";
import { isInvitationCode, type InvitationLink } from "./invitationLinks";

const KEY = "bizim-anilarimiz.pending-invitation";
const LOCAL_INTENT_TTL = 24 * 60 * 60 * 1000;
type Storage = Pick<typeof secureStorage, "getItem" | "setItem" | "removeItem">;
export type PendingInvitation = { code: string; receivedAt: number; expiresAt: number };
export type InvitationState = {
  invitation: PendingInvitation | null;
  notice: "expired" | "storage-error" | null;
};

/** Only an invitation intent is stored; no email, auth token or automatic acceptance. */
export function createPendingInvitationStore(storage: Storage, now = Date.now) {
  let state: InvitationState = { invitation: null, notice: null };
  let generation = 0;
  let writes = Promise.resolve();
  const listeners = new Set<() => void>();
  function publish(next: InvitationState) {
    state = next;
    for (const listener of listeners) listener();
  }
  function persist(invitation: PendingInvitation | null) {
    const write = writes.then(() => invitation
      ? storage.setItem(KEY, JSON.stringify(invitation)) : storage.removeItem(KEY));
    writes = write.catch(() => {
      publish({ ...state, notice: "storage-error" });
    });
    return writes;
  }
  async function clear(expectedCode?: string, notice: InvitationState["notice"] = null) {
    if (expectedCode && state.invitation?.code !== expectedCode) return;
    generation += 1;
    publish({ invitation: null, notice });
    await persist(null);
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async hydrate() {
      const readGeneration = generation;
      try {
        const raw = await storage.getItem(KEY);
        if (readGeneration !== generation || !raw) return;
        const saved = JSON.parse(raw) as Partial<PendingInvitation>;
        if (!isInvitationCode(saved.code ?? "") || !Number.isFinite(saved.receivedAt) ||
          !Number.isFinite(saved.expiresAt) || saved.receivedAt! > now() + 60_000 ||
          saved.expiresAt! > saved.receivedAt! + LOCAL_INTENT_TTL) {
          await clear();
          return;
        }
        if (saved.expiresAt! <= now()) await clear(undefined, "expired");
        else publish({ invitation: saved as PendingInvitation, notice: null });
      } catch {
        if (readGeneration === generation) await clear(undefined, "storage-error");
      }
    },
    async remember(link: InvitationLink) {
      if (link.status === "expired" || (link.expiresAt !== null && link.expiresAt <= now())) {
        await clear(undefined, "expired");
        return;
      }
      generation += 1;
      const invitation = { code: link.code, receivedAt: now(), expiresAt: Math.min(link.expiresAt ?? Infinity, now() + LOCAL_INTENT_TTL) };
      publish({ invitation, notice: null });
      await persist(invitation);
    },
    clear,
  };
}

export const pendingInvitation = createPendingInvitationStore(secureStorage);
