import type {
  BucketItem,
  BucketItemCreate,
  BucketItemUpdate,
  CapsuleCreate,
  Couple,
  CoupleUpdate,
  Dashboard,
  DeviceTokenRequest,
  DeviceTokenResponse,
  FutureCapsule,
  FutureCapsuleUpdate,
  Memory,
  MemoryCreate,
  MemoryComment,
  MemoryMediaInput,
  MemoryMapPoint,
  MemoryListFilters,
  MemoryUpdate,
  NudgeResponse,
  PairInviteCreate,
  PairInviteResponse,
  Profile,
  ProfileUpdate,
  RestorableCouple,
  ClaimChallenge,
  MessageResponse,
  SessionResponse,
  SpecialDate,
  SpecialDateCreate,
  SpecialDateUpdate,
  UploadPresignRequest,
  UploadPresignResponse,
} from "../types/api";
import { captureException, createRequestId } from "../lib/observability";
import { getPrivateCacheEpoch } from "../lib/relationshipCache";
import { normalizeMemoryListFilters } from "../lib/queryKeys";

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://127.0.0.1:8000";
export const DEMO_USER_ID = "demo-alice";
let accessToken: string | null = null;

const REQUEST_TIMEOUT_MS = 15_000;
const DEV_FALLBACK_ENABLED =
  (process.env.EXPO_PUBLIC_AUTH_DEV_FALLBACK_ENABLED ?? "").trim().toLowerCase() === "true";

// ─── authReady barrier ──────────────────────────────────────────────────────
// Every request() awaits this before sending. AuthContext calls markReady()
// once the auth state machine leaves hydrating/idle. The hydration timeout
// safeguard lives in AuthContext's mount effect (not here) so it can be
// properly scoped to the initial hydration phase and cleaned up on unmount.

let authReady: Promise<void>;
let resolveAuthReady: () => void;

function resetAuthReady() {
  authReady = new Promise<void>((res) => {
    resolveAuthReady = res;
  });
}
resetAuthReady();

// ─── Single-flight 401 refresh ──────────────────────────────────────────────

let refreshPromise: Promise<string | null> | null = null;
let refreshHandler: (() => Promise<string | null>) | null = null;
let onSessionLost: (() => void) | null = null;

async function ensureRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  if (!refreshHandler) return null;
  const handler = refreshHandler;
  // Defer the handler until the flight is assigned, including synchronous throws.
  const flight: Promise<string | null> = Promise.resolve()
    .then(() => refreshPromise === flight ? handler() : null)
    .catch(() => null)
    .finally(() => {
      if (refreshPromise === flight) refreshPromise = null;
    });
  refreshPromise = flight;
  return flight;
}

// ─── apiAuth — AuthContext calls these on status transitions ────────────────

export const apiAuth = {
  setAccessToken(token: string | null): void {
    accessToken = token;
  },
  markReady(): void {
    resolveAuthReady();
  },
  resetReady(): void {
    resetAuthReady();
  },
  resetRefresh(): void {
    // Account boundaries detach old work. A relationship change keeps the same
    // rotating refresh token, so it must continue sharing the current flight.
    refreshPromise = null;
  },
  setRefreshHandler(fn: (() => Promise<string | null>) | null): void {
    refreshHandler = fn;
  },
  setOnSessionLost(cb: (() => void) | null): void {
    onSessionLost = cb;
  },
};

// ─── Error class ────────────────────────────────────────────────────────────

export class ApiError extends Error {
  status: number;
  detail: string;
  requestId?: string;

  constructor(status: number, detail: string, requestId?: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.requestId = requestId;
  }
}

function logApiFailure(path: string, detail: string, status?: number, requestId?: string) {
  // M-047: yalnızca development modunda console'a yaz. Production'da gürültü
  // yapmasın; gerçek hatalar zaten captureException ile gönderiliyor.
  if (__DEV__) {
    console.warn("[api]", {
      path,
      status: status ?? "network",
      detail,
      requestId,
    });
  }
}

async function parseErrorDetail(response: Response): Promise<string> {
  try {
    const json = await response.json();
    if (typeof json.detail === "string") return json.detail;
    if (Array.isArray(json.detail)) {
      return json.detail
        .map((e: { msg?: string; loc?: string[] }) => e.msg ?? JSON.stringify(e))
        .join("; ");
    }
    return json.message ?? response.statusText ?? "İstek başarısız oldu.";
  } catch {
    try {
      const text = await response.text();
      return text || response.statusText || "İstek başarısız oldu.";
    } catch {
      return response.statusText || "İstek başarısız oldu.";
    }
  }
}

function buildHeaders(extraHeaders?: HeadersInit): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (DEV_FALLBACK_ENABLED) {
    headers["X-User-Id"] = DEMO_USER_ID;
  }
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }
  return headers;
}

type RequestOptions = {
  silentStatuses?: number[];
  /**
   * Oturum gerektirmeyen uçlar (giriş, kayıt, token yenileme, şifre sıfırlama).
   * Bunlar authReady barrier'ini beklemez ve 401 aldıklarında token yenileme
   * denemez — aksi halde giriş isteği "oturum hazır" beklerken kilitlenirdi.
   */
  skipAuth?: boolean;
};

// Internal marker so the 401-retry path does not loop.
type InternalInit = RequestInit & { __isRetry?: boolean };

// ─── Shared auth-retry helper ────────────────────────────────────────────────
// Used by both request() and exportMemoriesZip() to avoid duplicating the
// single-flight refresh logic.

function assertRequestScope(epoch: number | undefined, requestId?: string): void {
  if (epoch !== undefined && epoch !== getPrivateCacheEpoch()) {
    throw new ApiError(0, "İşlem sırasında hesap veya partner değişti.", requestId);
  }
}

async function withAuthRetry(
  doFetch: () => Promise<Response>,
  assertScope: () => void,
): Promise<Response> {
  const response = await doFetch();
  assertScope();
  if (response.status === 401) {
    const newToken = await ensureRefresh();
    // A previous scope's refresh must neither retry its request nor overwrite
    // the credentials already adopted by the next account or relationship.
    assertScope();
    if (newToken) {
      accessToken = newToken;
      // M-019: doFetch closure'ı yenilenen accessToken'i okur. Retry tek bir
      // fetch çalıştırır; ikinci 401 gelirse loop'a girmemek için recursive
      // çağrı YOK. Bu yeni 401 token'in refresh sonrası bile geçersiz olduğu
      // anlamına geldiği için session-lost olarak işle.
      const retryResponse = await doFetch();
      assertScope();
      if (retryResponse.status === 401) {
        onSessionLost?.();
      }
      return retryResponse;
    }
    onSessionLost?.();
  }
  return response;
}

async function awaitReadyOrAbort(signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  await Promise.race([
    authReady,
    new Promise<void>((_, reject) => {
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    }),
  ]);
}

async function request<T>(path: string, init?: InternalInit, options?: RequestOptions): Promise<T> {
  const epoch = options?.skipAuth ? undefined : getPrivateCacheEpoch();
  const requestId = createRequestId();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  // Y-5: authReady barrier'i AbortSignal'a duyarlı bekle. Aksi halde signOut
  // sonrası kapanan barrier'da, devam eden istekler kilitlenip timeout'a kadar
  // bekleyebilir. Race ile timeout abort signal'i bekleme döngüsünü de keser.
  try {
    if (!options?.skipAuth) {
      await awaitReadyOrAbort(controller.signal);
      assertRequestScope(epoch, requestId);
    }
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError(0, "İstek iptal edildi.", requestId);
    }
    throw err;
  }

  const isRetry = Boolean(init?.__isRetry);

  async function doFetch(): Promise<Response> {
    assertRequestScope(epoch, requestId);
    return fetch(`${API_URL}${path}`, {
      ...init,
      __isRetry: undefined,
      signal: controller.signal,
      headers: buildHeaders({
        ...(init?.headers as Record<string, string> | undefined),
        "X-Request-ID": requestId,
      }),
    } as RequestInit);
  }

  let response: Response;
  try {
    if (isRetry || options?.skipAuth) {
      // Retry ya da oturumsuz uç — token yenileme döngüsüne girme.
      response = await doFetch();
    } else {
      response = await withAuthRetry(doFetch, () => assertRequestScope(epoch, requestId));
    }
  } catch (err: unknown) {
    if (err instanceof ApiError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      logApiFailure(path, "Bağlantı zaman aşımına uğradı.", undefined, requestId);
      captureException(err, { area: "api", path, requestId, reason: "timeout" });
      throw new ApiError(0, "Bağlantı zaman aşımına uğradı.", requestId);
    }
    logApiFailure(path, "Ağ bağlantısı kurulamadı. İnternet bağlantınızı kontrol edin.", undefined, requestId);
    captureException(err, { area: "api", path, requestId, reason: "network" });
    throw new ApiError(0, "Ağ bağlantısı kurulamadı. İnternet bağlantınızı kontrol edin.", requestId);
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const responseRequestId = response.headers.get("X-Request-ID") ?? requestId;
    // 403 = kimliği doğrulanmış ama bu işleme yetkili değil (başkasının anısını
    // düzenlemek gibi). Oturum sorunu değildir; kullanıcıyı çıkışa zorlamayız.
    // Oturum kaybı yalnızca yenilemesi de başarısız olan 401'de tetiklenir.
    const detail = await parseErrorDetail(response);
    if (!options?.silentStatuses?.includes(response.status)) {
      logApiFailure(path, detail, response.status, responseRequestId);
    }
    if (response.status >= 500) {
      captureException(new ApiError(response.status, detail, responseRequestId), {
        area: "api",
        path,
        requestId: responseRequestId,
        status: response.status,
      });
    }
    throw new ApiError(response.status, detail, responseRequestId);
  }

  if (response.status === 204) {
    return undefined as unknown as T;
  }

  return response.json() as Promise<T>;
}

/**
 * Eski sunucu bu iki alanı göndermez. Onay gerekiyor sayılır: istemci, sunucu
 * açıkça gerekmediğini söylemeden karşı tarafın onayı olmadan bağlantı açmaz.
 */
function withRestoreDefaults(data: RestorableCouple): RestorableCouple {
  return { ...data, requires_consent: data.requires_consent ?? true, request: data.request ?? null };
}

export const api = {
  // ── Legacy shims kept for one commit; AuthContext now uses apiAuth directly.
  // These will be removed once AuthContext migration is complete.
  setAccessToken(token: string | null) {
    apiAuth.setAccessToken(token);
  },
  setOnUnauthorized(cb: (() => void) | null) {
    apiAuth.setOnSessionLost(cb);
  },

  /**
   * Anılarımı dışa aktar (ZIP). Auth barrier + abort/timeout + single-flight
   * refresh applied, same as request(). authReady AbortSignal'a duyarlı beklenir
   * (nadir kilit riski kapatılır).
   */
  async exportMemoriesZip(): Promise<Blob> {
    const epoch = getPrivateCacheEpoch();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      await awaitReadyOrAbort(controller.signal);
      assertRequestScope(epoch);
    } catch (err) {
      clearTimeout(timeoutId);
      if (err instanceof Error && err.name === "AbortError") {
        throw new ApiError(0, "İstek iptal edildi.");
      }
      throw err;
    }

    async function doFetch(): Promise<Response> {
      assertRequestScope(epoch);
      return fetch(`${API_URL}/memories/export`, {
        signal: controller.signal,
        headers: buildHeaders(),
      });
    }

    let response: Response;
    try {
      response = await withAuthRetry(doFetch, () => assertRequestScope(epoch));
    } catch (err: unknown) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new ApiError(0, "Bağlantı zaman aşımına uğradı.");
      }
      throw new ApiError(0, "Ağ bağlantısı kurulamadı. İnternet bağlantınızı kontrol edin.");
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      const detail = await parseErrorDetail(response);
      throw new ApiError(response.status, detail);
    }
    return response.blob();
  },

  // ─── Kimlik doğrulama ─────────────────────────────────────────────────────
  // Bu uçlar oturum gerektirmez; `skipAuth` ile barrier beklemeden gönderilir,
  // aksi halde giriş isteği "oturum hazır" beklerken kilitlenirdi.

  register(payload: { email: string; password: string; full_name?: string }) {
    return request<SessionResponse>(
      "/auth/register",
      { method: "POST", body: JSON.stringify(payload) },
      { skipAuth: true },
    );
  },
  login(payload: { email: string; password: string }) {
    return request<SessionResponse>(
      "/auth/login",
      { method: "POST", body: JSON.stringify(payload) },
      { skipAuth: true },
    );
  },
  refreshSession(refreshToken: string) {
    return request<SessionResponse>(
      "/auth/refresh",
      { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) },
      { skipAuth: true },
    );
  },
  logout(refreshToken: string | null, allSessions = false) {
    return request<MessageResponse>(
      "/auth/logout",
      {
        method: "POST",
        body: JSON.stringify({ refresh_token: refreshToken, all_sessions: allSessions }),
      },
      { skipAuth: true },
    );
  },
  requestPasswordReset(email: string) {
    return request<MessageResponse>(
      "/auth/forgot-password",
      { method: "POST", body: JSON.stringify({ email }) },
      { skipAuth: true },
    );
  },
  resetPassword(token: string, password: string) {
    return request<MessageResponse>(
      "/auth/reset-password",
      { method: "POST", body: JSON.stringify({ token, password }) },
      { skipAuth: true },
    );
  },
  verifyEmail(token: string) {
    return request<MessageResponse>(
      "/auth/verify-email",
      { method: "POST", body: JSON.stringify({ token }) },
      { skipAuth: true },
    );
  },
  changePassword(currentPassword: string, newPassword: string) {
    return request<MessageResponse>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    });
  },
  resendVerification() {
    return request<MessageResponse>("/auth/resend-verification", { method: "POST" });
  },
  claimByDevice(deviceToken: string) {
    return request<ClaimChallenge>(
      "/auth/claim/device",
      { method: "POST", body: JSON.stringify({ device_token: deviceToken }) },
      { skipAuth: true, silentStatuses: [404] },
    );
  },
  claimComplete(claimToken: string, password: string) {
    return request<SessionResponse>(
      "/auth/claim/complete",
      { method: "POST", body: JSON.stringify({ claim_token: claimToken, password }) },
      { skipAuth: true },
    );
  },
  getMe() {
    return request<Profile>("/me");
  },
  updateMe(data: ProfileUpdate) {
    return request<Profile>("/me", {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },
  getCouple() {
    return request<Couple>("/couple");
  },
  async getOptionalCouple() {
    try {
      return await request<Couple>("/couple", undefined, { silentStatuses: [404] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
  createInvite(payload: PairInviteCreate) {
    // Backend `PairInviteResponse` döner (id + code + invitee_email + expires_at + created_at).
    return request<PairInviteResponse>("/pair-invites", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  recoverInvite(email: string) {
    return request<{ code: string; expires_at: string }>("/pair-invites/recover", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  },
  redeemInvite(code: string) {
    return request<Couple>("/pair-invites/redeem", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
  },
  listMemories() {
    return request<Memory[]>("/memories");
  },
  listMemoriesPaged(limit: number, offset: number, filters?: MemoryListFilters) {
    const normalized = normalizeMemoryListFilters(filters);
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (normalized.q) params.set("q", normalized.q);
    if (normalized.media_type) params.set("media_type", normalized.media_type);
    return request<Memory[]>(`/memories?${params.toString()}`);
  },
  createMemory(payload: MemoryCreate) {
    return request<Memory>("/memories", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  getDashboard() {
    return request<Dashboard>("/dashboard");
  },
  listBucketItems() {
    return request<BucketItem[]>("/bucket-list");
  },
  createBucketItem(data: BucketItemCreate) {
    return request<BucketItem>("/bucket-list", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
  updateBucketItem(id: string, data: BucketItemUpdate) {
    return request<BucketItem>(`/bucket-list/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },
  completeBucketItem(id: string, proofMemoryId: string) {
    return request<BucketItem>(`/bucket-list/${id}/complete`, {
      method: "POST",
      body: JSON.stringify({ proof_memory_id: proofMemoryId }),
    });
  },
  uncompleteBucketItem(id: string) {
    return request<BucketItem>(`/bucket-list/${id}/uncomplete`, { method: "POST" });
  },
  archiveBucketItem(id: string) {
    return request<BucketItem>(`/bucket-list/${id}/archive`, { method: "POST" });
  },
  unarchiveBucketItem(id: string) {
    return request<BucketItem>(`/bucket-list/${id}/unarchive`, { method: "POST" });
  },
  deleteBucketItem(id: string) {
    return request<{ message: string }>(`/bucket-list/${id}`, {
      method: "DELETE",
    });
  },
  createCapsule(data: CapsuleCreate) {
    return request<FutureCapsule>("/future-capsules", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
  listCapsules() {
    return request<FutureCapsule[]>("/future-capsules");
  },
  unlockCapsule(id: string) {
    return request<FutureCapsule>(`/future-capsules/${id}/unlock`, { method: "POST" });
  },
  listSpecialDates() {
    return request<SpecialDate[]>("/special-dates");
  },
  createSpecialDate(data: SpecialDateCreate) {
    return request<SpecialDate>("/special-dates", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
  updateSpecialDate(id: string, data: SpecialDateUpdate) {
    return request<SpecialDate>(`/special-dates/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },
  deleteSpecialDate(id: string) {
    return request<{ message: string }>(`/special-dates/${id}`, {
      method: "DELETE",
    });
  },
  createUploadPresign(data: UploadPresignRequest) {
    return request<UploadPresignResponse>("/uploads/presign", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
  getMemory(id: string) {
    return request<Memory>(`/memories/${id}`);
  },
  deleteMemory(id: string) {
    return request<void>(`/memories/${id}`, { method: "DELETE" });
  },
  updateMemory(id: string, patch: MemoryUpdate) {
    return request<Memory>(`/memories/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
  addComment(memoryId: string, body: string) {
    return request<MemoryComment>(`/memories/${memoryId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  },
  addMemoryMedia(
    memoryId: string,
    media: MemoryMediaInput[],
    clientOperationId?: string,
  ) {
    return request<Memory>(`/memories/${memoryId}/media`, {
      method: "POST",
      body: JSON.stringify({ media, client_operation_id: clientOperationId }),
    });
  },
  deleteMemoryMedia(memoryId: string, mediaId: string) {
    return request<{ message: string }>(`/memories/${memoryId}/media/${mediaId}`, {
      method: "DELETE",
    });
  },
  getMemoryMap() {
    return request<MemoryMapPoint[]>("/memories/map");
  },
  updateCouple(data: CoupleUpdate) {
    return request<Couple>("/couple", {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },
  async getRestorableCouple() {
    return withRestoreDefaults(await request<RestorableCouple>("/couple/restorable"));
  },
  async createRestoreRequest() {
    return withRestoreDefaults(
      await request<RestorableCouple>("/couple/restore-requests", { method: "POST" }),
    );
  },
  acceptRestoreRequest(archivedCoupleId: RestorableCouple["archived_couple_id"]) {
    return request<Couple>("/couple/restore-requests/accept", {
      method: "POST",
      body: JSON.stringify({ archived_couple_id: archivedCoupleId }),
    });
  },
  async declineRestoreRequest(archivedCoupleId: RestorableCouple["archived_couple_id"]) {
    return withRestoreDefaults(
      await request<RestorableCouple>("/couple/restore-requests/decline", {
        method: "POST",
        body: JSON.stringify({ archived_couple_id: archivedCoupleId }),
      }),
    );
  },
  async cancelRestoreRequest() {
    return withRestoreDefaults(
      await request<RestorableCouple>("/couple/restore-requests", { method: "DELETE" }),
    );
  },
  restoreCouple() {
    return request<Couple>("/couple/restore", { method: "POST" });
  },
  sendNudge() {
    return request<NudgeResponse>("/nudges/think-of-you", { method: "POST" });
  },
  registerDevice(data: DeviceTokenRequest) {
    return request<DeviceTokenResponse>("/devices", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
  unregisterDevice(token: string, logoutAccessToken?: string) {
    // Logout has already dropped the identity; cleanup uses its captured token
    // and cannot refresh or report session loss against a subsequent login.
    return request<void>(
      `/devices/${encodeURIComponent(token)}`,
      {
        method: "DELETE",
        ...(logoutAccessToken ? { headers: { Authorization: `Bearer ${logoutAccessToken}` } } : {}),
      },
      logoutAccessToken ? { skipAuth: true } : undefined,
    );
  },
  listBucketItemsPaged(limit: number, offset: number) {
    return request<BucketItem[]>(`/bucket-list?limit=${limit}&offset=${offset}`);
  },
  listSpecialDatesPaged(limit: number, offset: number) {
    return request<SpecialDate[]>(`/special-dates?limit=${limit}&offset=${offset}`);
  },
  listCapsulesPaged(limit: number, offset: number) {
    return request<FutureCapsule[]>(`/future-capsules?limit=${limit}&offset=${offset}`);
  },
  updateCapsule(id: string, patch: FutureCapsuleUpdate) {
    return request<FutureCapsule>(`/future-capsules/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
  deleteCapsule(id: string) {
    return request<{ message: string }>(`/future-capsules/${id}`, {
      method: "DELETE",
    });
  },
  deleteMemoryComment(memoryId: string, commentId: string) {
    return request<{ message: string }>(`/memories/${memoryId}/comments/${commentId}`, {
      method: "DELETE",
    });
  },
  deleteAccount() {
    return request<{ message: string }>("/me", {
      method: "DELETE",
    });
  },
};
