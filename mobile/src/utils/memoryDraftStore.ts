import type { PersistedSubmission, SubmissionAsset, SubmissionInput } from "./memorySubmission";

export type MemoryDraft = {
  version: 1;
  scope: string;
  updatedAt: number;
  revision: number;
  metadata: SubmissionInput["metadata"];
  assets: SubmissionAsset[];
  submission: PersistedSubmission | null;
  memoryId?: string;
};
export type DraftSlot = "create" | "append";
type Dependencies = {
  storage: { getItem: (key: string) => Promise<string | null>; setItem: (key: string, value: string) => Promise<void>; removeItem: (key: string) => Promise<void> };
  files: { retain: (asset: SubmissionAsset) => Promise<SubmissionAsset>; remove: (uri: string) => Promise<void>; exists: (uri: string) => Promise<boolean>; prune?: (all: boolean, retained: ReadonlySet<string>) => Promise<void> };
  now?: () => number;
  onError?: (error: unknown) => void;
};
const key = (slot: DraftSlot) => `darling.memoryDraft.${slot}.v1`;
const slots: DraftSlot[] = ["create", "append"];
const RETENTION = 7 * 24 * 60 * 60 * 1000;

/** Two encrypted metadata slots; media bytes stay in app-private files. */
export function createMemoryDraftStore(deps: Dependencies) {
  let activeScope: string | null = null;
  let generation = 0;
  let tail: Promise<unknown> = Promise.resolve();
  const now = deps.now ?? Date.now;
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  }
  async function versions(slot: DraftSlot): Promise<(MemoryDraft | null)[]> {
    return Promise.all([0, 1].map(async (index) => {
      const journalKey = `${key(slot)}.${index}`;
      const raw = await deps.storage.getItem(journalKey);
      if (!raw) return null;
      try {
        const record = JSON.parse(raw) as MemoryDraft;
        if (!record || !Number.isSafeInteger(record.revision) || record.revision < 1) throw new Error("Invalid draft");
        return record;
      } catch { await deps.storage.removeItem(journalKey); return null; }
    }));
  }
  async function read(slot: DraftSlot): Promise<MemoryDraft | null> {
    return (await versions(slot)).filter((record): record is MemoryDraft => !!record).sort((a, b) => b.revision - a.revision)[0] ?? null;
  }
  async function removeRecord(slot: DraftSlot, draft: MemoryDraft | null) {
    const records = await versions(slot);
    await Promise.all([0, 1].map((index) => deps.storage.removeItem(`${key(slot)}.${index}`)));
    const uris = new Set([draft, ...records].flatMap((record) => Array.isArray(record?.assets) ? record.assets.map((asset) => asset.uri) : []));
    await Promise.all([...uris].map((uri) => deps.files.remove(uri)));
  }
  function assertScope(scope: string, token: number) {
    if (!scope || activeScope !== scope || token !== generation) throw new Error("Taslak sırasında hesap veya partner değişti.");
  }
  function setScope(next: string | null) {
    if (next === activeScope) return;
    const previous = activeScope;
    activeScope = next;
    generation++;
    // Initial auth hydration has no known previous owner: preserve restart recovery.
    if (previous || next) void enqueue(async () => {
      const retained = new Set<string>();
      for (const slot of slots) {
        const draft = await read(slot);
        if (draft && (draft.scope === previous || (next && draft.scope !== next) || now() - draft.updatedAt > RETENTION)) {
          await removeRecord(slot, draft);
        } else if (draft && next && draft.scope === next) {
          // Native copies/backup restores may preserve an old source mtime.
          // Both journals remain recoverable, so retain their referenced files.
          for (const record of await versions(slot)) {
            if (record?.scope === next && Array.isArray(record.assets)) {
              for (const asset of record.assets) retained.add(asset.uri);
            }
          }
        }
      }
      await deps.files.prune?.(!!previous, retained);
    }).catch((error) => deps.onError?.(error));
  }
  return {
    setScope,
    invalidateScope: () => setScope(null),
    idle: () => tail,
    async load(slot: DraftSlot, scope: string, _memoryId?: string): Promise<MemoryDraft | null> {
      const token = generation;
      return enqueue(async () => {
        assertScope(scope, token);
        const draft = await read(slot);
        assertScope(scope, token);
        if (!draft) return null;
        if (draft.version !== 1 || draft.scope !== scope || !Array.isArray(draft.assets) || draft.assets.length > 10 ||
          !draft.metadata || !Number.isFinite(draft.updatedAt) || now() - draft.updatedAt > RETENTION ||
          draft.updatedAt > now() + 60000) {
          await removeRecord(slot, draft);
          return null;
        }
        // Missing files must not erase an uncertain operation or its uploaded paths.
        const uploadedIds = new Set(draft.submission?.uploaded?.map(([id]) => id) ?? []);
        for (const asset of draft.assets) {
          if (!uploadedIds.has(asset.id) && !await deps.files.exists(asset.uri)) {
            // Keep the operation replayable; the UI reports the missing file on retry.
            asset.fileSize = undefined;
          }
        }
        assertScope(scope, token);
        return draft;
      });
    },
    async save(slot: DraftSlot, scope: string, value: Omit<MemoryDraft, "version" | "scope" | "updatedAt" | "revision">) {
      const token = generation;
      return enqueue(async () => {
        assertScope(scope, token);
        const previous = await read(slot);
        assertScope(scope, token);
        if (slot === "append" && previous?.scope === scope && previous.memoryId !== value.memoryId && !previous.submission?.complete) {
          throw new Error("Önce diğer anının medya taslağını tamamla.");
        }
        const revision = (previous?.revision ?? 0) + 1;
        const records = await versions(slot);
        const erased = records[revision % 2];
        const draft: MemoryDraft = { ...value, version: 1, scope, updatedAt: now(), revision };
        // Alternate encrypted records: a process kill during key/cipher replacement
        // leaves the preceding immutable operation recoverable.
        await deps.storage.setItem(`${key(slot)}.${revision % 2}`, JSON.stringify(draft));
        assertScope(scope, token);
        const retained = new Set([draft, records[1 - revision % 2]].flatMap((record) => record?.assets?.map((asset) => asset.uri) ?? []));
        if (erased?.scope === scope) await Promise.all(erased.assets.filter((asset) => !retained.has(asset.uri)).map((asset) => deps.files.remove(asset.uri)));
      });
    },
    retain(scope: string, assets: SubmissionAsset[]) {
      const token = generation;
      return enqueue(async () => {
      const retained: SubmissionAsset[] = [];
      try {
        assertScope(scope, token);
        for (const asset of assets) {
          retained.push(await deps.files.retain(asset));
          assertScope(scope, token);
        }
        return retained;
      } catch (error) {
        await Promise.all(retained.map((asset) => deps.files.remove(asset.uri)));
        throw error;
      }
      });
    },
    async clear(slot: DraftSlot, scope: string, memoryId?: string) {
      return enqueue(async () => {
        const draft = await read(slot);
        if (draft?.scope === scope && (slot === "create" || draft.memoryId === memoryId)) await removeRecord(slot, draft);
      });
    },
  };
}
