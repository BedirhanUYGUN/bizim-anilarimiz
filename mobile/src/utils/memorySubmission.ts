import type { Memory, MemoryCreate, MemoryMediaInput } from "../types/api";

export type SubmissionAsset = {
  id: string;
  uri: string;
  fileName: string;
  mimeType: string;
  type: "photo" | "video";
  fileSize?: number;
};

export type SubmissionInput = {
  metadata: Omit<MemoryCreate, "media" | "client_operation_id">;
  assets: SubmissionAsset[];
};

type Dependencies = {
  getScope: () => string | null;
  createOperationId?: () => string;
  upload: (asset: SubmissionAsset) => Promise<MemoryMediaInput>;
  create: (payload: MemoryCreate) => Promise<Memory>;
  append: (memoryId: string, media: MemoryMediaInput[], operationId: string) => Promise<Memory>;
  initialMemory?: { id: string; mediaCount: number };
  persist?: (state: PersistedSubmission | null) => Promise<void>;
};

type PendingWrite = {
  kind: "create" | "append";
  operationId: string;
  payload: MemoryCreate;
  assetIds: string[];
};

type Snapshot = {
  scope: string;
  metadata: SubmissionInput["metadata"];
  assets: SubmissionAsset[];
  uploaded: Map<string, MemoryMediaInput>;
  attached: Set<string>;
  memoryId: string | null;
  pending: PendingWrite | null;
  blockedError?: unknown;
  ambiguousWriteSeen: boolean;
  complete: boolean;
};

export type PersistedSubmission = {
  version: 1;
  metadata: SubmissionInput["metadata"];
  assets: SubmissionAsset[];
  uploaded: [string, MemoryMediaInput][];
  attached: string[];
  memoryId: string | null;
  pending: PendingWrite | null;
  blocked?: { status?: number; detail: string };
  ambiguousWriteSeen: boolean;
  complete: boolean;
};

type Failure = { asset: SubmissionAsset; reason: string };
export type SubmissionResult =
  | { status: "busy" }
  | { status: "discarded" }
  | { status: "partial" | "complete"; memoryId: string | null; remainingAssets: SubmissionAsset[]; failures: Failure[] };

class ScopeChanged extends Error {}

/** Refreshing a token or refetching couple data does not change ownership. */
export function getSubmissionIdentity(
  authStatus: string,
  userId: string | undefined,
  couple: { id: string } | null | undefined,
): string | null {
  if ((authStatus !== "authenticated" && authStatus !== "refreshing") || !userId || couple === undefined) return null;
  return `${userId}:${couple?.id ?? "solo"}`;
}

/** The session module installs getRandomValues before an authenticated screen mounts. */
export function createOperationId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isRetryableWrite(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  // An unknown transport/parse error can also mean the server committed the POST.
  return status == null || status === 0 || status === 408 || status === 429 || status >= 500;
}

function errorMessage(error: unknown): string {
  const detail = (error as { detail?: string } | null)?.detail;
  return detail ?? (error instanceof Error ? error.message : "Dosya yüklenemedi.");
}

/** One screen submission. Keeps ambiguous writes immutable until acknowledged. */
export function createMemorySubmission(deps: Dependencies) {
  let snapshot: Snapshot | null = null;
  let running = false;
  let generation = 0;
  const operationId = () => (deps.createOperationId ?? createOperationId)();

  function exportState(): PersistedSubmission | null {
    if (!snapshot) return null;
    const { metadata, assets, uploaded, attached, memoryId, pending, blockedError, ambiguousWriteSeen, complete } = snapshot;
    return JSON.parse(JSON.stringify({ version: 1, metadata, assets, uploaded: [...uploaded], attached: [...attached],
      memoryId, pending, ambiguousWriteSeen, complete,
      blocked: blockedError ? { status: (blockedError as { status?: number }).status, detail: errorMessage(blockedError) } : undefined,
    })) as PersistedSubmission;
  }

  async function checkpoint(current: Snapshot, startedGeneration: number) {
    assertScope(current, startedGeneration);
    await deps.persist?.(exportState());
    assertScope(current, startedGeneration);
  }

  function assertScope(current: Snapshot, startedGeneration: number) {
    if (generation !== startedGeneration || deps.getScope() !== current.scope) throw new ScopeChanged();
  }

  async function submit(input: SubmissionInput): Promise<SubmissionResult> {
    if (running) return { status: "busy" };
    const scope = deps.getScope();
    if (!scope || (snapshot && snapshot.scope !== scope)) {
      snapshot = null;
      return { status: "discarded" };
    }
    if (snapshot?.blockedError) throw snapshot.blockedError;
    if (!snapshot && input.assets.length > 10) throw new Error("Bir anıya en fazla 10 dosya ekleyebilirsin.");
    if (!snapshot && deps.initialMemory && deps.initialMemory.mediaCount + input.assets.length > 30) {
      throw new Error("Bir anıda toplam en fazla 30 dosya olabilir.");
    }
    if (!snapshot && !input.metadata.text?.trim() && input.assets.length === 0) {
      throw new Error("Bir not veya fotoğraf/video ekle.");
    }
    running = true;
    const startedGeneration = generation;
    snapshot ??= {
      scope, metadata: { ...input.metadata }, assets: input.assets.map((asset) => ({ ...asset })),
      uploaded: new Map(), attached: new Set(), memoryId: deps.initialMemory?.id ?? null, pending: null, complete: false, ambiguousWriteSeen: false,
    };
    const current = snapshot;
    const failures: Failure[] = [];

    async function commitPending() {
      const pending = current.pending!;
      assertScope(current, startedGeneration);
      let memory: Memory;
      try {
        // Persist the exact operation before it can reach the server.
        await checkpoint(current, startedGeneration);
        memory = pending.kind === "create"
          ? await deps.create(pending.payload)
          : await deps.append(current.memoryId!, pending.payload.media!, pending.operationId);
        if (typeof memory?.id !== "string" || !memory.id.trim() ||
          (pending.kind === "append" && memory.id !== current.memoryId)) {
          // A successful status without the expected identity is still an
          // ambiguous write. Keep its operation ID, payload, and uploaded paths.
          throw new Error("Anı kaydının yanıtı doğrulanamadı. Aynı kaydı yeniden deneyebilirsin.");
        }
      } catch (error) {
        assertScope(current, startedGeneration);
        if (isRetryableWrite(error)) current.ambiguousWriteSeen = true;
        else current.blockedError = error;
        await checkpoint(current, startedGeneration);
        throw error;
      }
      assertScope(current, startedGeneration);
      current.memoryId = memory.id;
      for (const id of pending.assetIds) current.attached.add(id);
      current.pending = null;
      await checkpoint(current, startedGeneration);
    }

    try {
      await checkpoint(current, startedGeneration);
      // A timeout must replay the exact write before preparing any new uploads.
      if (current.pending) await commitPending();
      for (const asset of current.assets) {
        assertScope(current, startedGeneration);
        if (current.uploaded.has(asset.id)) continue;
        try {
          const media = await deps.upload(asset);
          assertScope(current, startedGeneration);
          current.uploaded.set(asset.id, { ...media });
          await checkpoint(current, startedGeneration);
        } catch (error) {
          if (error instanceof ScopeChanged) throw error;
          assertScope(current, startedGeneration);
          failures.push({ asset, reason: errorMessage(error) });
        }
      }
      const unattached = current.assets.filter((asset) =>
        current.uploaded.has(asset.id) && !current.attached.has(asset.id));
      const media = unattached.map((asset) => ({ ...current.uploaded.get(asset.id)! }));
      if ((!current.memoryId && (media.length > 0 || current.metadata.text?.trim())) ||
        (current.memoryId && media.length > 0)) {
        const id = operationId();
        current.pending = {
          kind: current.memoryId ? "append" : "create", operationId: id,
          payload: { ...current.metadata, media, client_operation_id: id },
          assetIds: unattached.map((asset) => asset.id),
        };
        await commitPending();
      }
      const remainingAssets = current.assets.filter((asset) => !current.attached.has(asset.id));
      current.complete = !!current.memoryId && remainingAssets.length === 0;
      // Nothing reached a write endpoint: the user can remove a bad file or edit.
      if (!current.memoryId && !current.pending && current.uploaded.size === 0) snapshot = null;
      await deps.persist?.(exportState());
      assertScope(current, startedGeneration);
      return {
        status: current.complete ? "complete" : "partial", memoryId: current.memoryId,
        remainingAssets, failures,
      };
    } catch (error) {
      if (error instanceof ScopeChanged) {
        if (snapshot === current) snapshot = null;
        return { status: "discarded" };
      }
      throw error;
    } finally {
      running = false;
    }
  }

  return {
    submit,
    exportState,
    restore: (saved: PersistedSubmission): boolean => {
      const scope = deps.getScope();
      if (running || !scope || saved?.version !== 1 || !Array.isArray(saved.assets) || saved.assets.length > 10 ||
        !Array.isArray(saved.uploaded) || !Array.isArray(saved.attached) ||
        (deps.initialMemory && saved.memoryId !== deps.initialMemory.id)) return false;
      snapshot = { ...saved, scope, metadata: { ...saved.metadata }, assets: saved.assets.map((asset) => ({ ...asset })),
        uploaded: new Map(saved.uploaded), attached: new Set(saved.attached),
        blockedError: saved.blocked ? Object.assign(new Error(saved.blocked.detail), saved.blocked) : undefined,
      };
      return true;
    },
    getState: () => ({
      started: !!snapshot, memoryId: snapshot?.memoryId ?? null,
      pending: !!snapshot?.pending, blocked: !!snapshot?.blockedError,
      canEdit: !!snapshot?.blockedError && (!snapshot.memoryId || !!deps.initialMemory) && !snapshot.ambiguousWriteSeen,
      complete: snapshot?.complete ?? false,
    }),
    releaseForEditing: () => {
      // Never rotate an ambiguous operation, nor turn a created memory into a new one.
      if (running || !snapshot || (snapshot.memoryId && !deps.initialMemory) || snapshot.ambiguousWriteSeen || (snapshot.pending && !snapshot.blockedError)) return false;
      generation += 1;
      snapshot = null;
      return true;
    },
    discard: () => { generation += 1; snapshot = null; },
  };
}
