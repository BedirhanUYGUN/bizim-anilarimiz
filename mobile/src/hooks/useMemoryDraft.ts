import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useCoupleQuery } from "./useCouple";
import { getSubmissionIdentity } from "../utils/memorySubmission";
import { memoryDrafts } from "../lib/memoryDrafts";
import type { DraftSlot, MemoryDraft } from "../utils/memoryDraftStore";
import { getPrivateCacheEpoch } from "../lib/relationshipCache";

export function useMemoryDraftBoundary() {
  const { session, status } = useAuth();
  const couple = useCoupleQuery();
  const scope = getSubmissionIdentity(status, session?.user.id, couple.data);
  const epoch = getPrivateCacheEpoch();
  useLayoutEffect(() => {
    if (scope || status === "unauthenticated" || status === "recovering") memoryDrafts.setScope(scope);
  }, [scope, status, epoch]);
}

export function useMemoryDraft(slot: DraftSlot, memoryId?: string) {
  const { session, status } = useAuth();
  const couple = useCoupleQuery();
  const scope = getSubmissionIdentity(status, session?.user.id, couple.data);
  const epoch = getPrivateCacheEpoch();
  const current = useRef(scope); current.current = scope;
  const [state, setState] = useState<{ scope: string | null; epoch: number; ready: boolean; draft: MemoryDraft | null; error: string | null }>({ scope: null, epoch: -1, ready: false, draft: null, error: null });
  useEffect(() => {
    let active = true;
    if (!scope) return;
    memoryDrafts.setScope(scope);
    void memoryDrafts.load(slot, scope, memoryId).then((draft) => {
      if (active && scope === current.current && epoch === getPrivateCacheEpoch()) setState({ scope, epoch, ready: true, draft, error: null });
    }).catch(() => {
      if (active && scope === current.current && epoch === getPrivateCacheEpoch()) setState({ scope, epoch, ready: false, draft: null, error: "Taslak okunamadı. Yerel depolamayı kontrol edip tekrar aç." });
    });
    return () => { active = false; };
  }, [scope, epoch, slot, memoryId]);
  const save = useCallback(async (value: Omit<MemoryDraft, "version" | "scope" | "updatedAt" | "revision">) => {
    if (!scope || current.current !== scope || epoch !== getPrivateCacheEpoch()) throw new Error("Taslak kapsamı değişti.");
    await memoryDrafts.save(slot, scope, value);
  }, [scope, epoch, slot]);
  const clear = useCallback(async () => { if (scope) await memoryDrafts.clear(slot, scope, memoryId); }, [scope, slot, memoryId]);
  const retain = useCallback(async (assets: MemoryDraft["assets"]) => {
    if (!scope) throw new Error("Oturum henüz hazır değil.");
    return memoryDrafts.retain(scope, assets);
  }, [scope]);
  return { scope, ready: !!scope && state.scope === scope && state.epoch === epoch && state.ready,
    draft: state.scope === scope && state.epoch === epoch ? state.draft : null, error: state.error, save, clear, retain };
}
