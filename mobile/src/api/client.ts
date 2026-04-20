import type {
  BucketItem,
  BucketItemCreate,
  BucketItemUpdate,
  CapsuleCreate,
  Couple,
  CoupleUpdate,
  DailyQuestion,
  DailyQuestionResults,
  Dashboard,
  DeviceTokenRequest,
  DeviceTokenResponse,
  FutureCapsule,
  Memory,
  MemoryComment,
  MemoryMapPoint,
  NudgeResponse,
  Profile,
  ProfileUpdate,
  SpecialDate,
  SpecialDateCreate,
  SpecialDateUpdate,
  UploadPresignRequest,
  UploadPresignResponse,
} from "../types/api";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://127.0.0.1:8000";
export const DEMO_USER_ID = "demo-alice";
let accessToken = process.env.EXPO_PUBLIC_SUPABASE_ACCESS_TOKEN ?? null;
let onUnauthorized: (() => void) | null = null;

const REQUEST_TIMEOUT_MS = 15_000;

// 1A — Custom error class
export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // 1B — Timeout with AbortController
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        "X-User-Id": DEMO_USER_ID,
        ...(init?.headers ?? {}),
      },
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError(0, "Bağlantı zaman aşımına uğradı.");
    }
    throw new ApiError(0, "Ağ bağlantısı kurulamadı. İnternet bağlantınızı kontrol edin.");
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    // 1C — 401/403 auto-logout
    if ((response.status === 401 || response.status === 403) && onUnauthorized) {
      onUnauthorized();
    }
    const detail = await parseErrorDetail(response);
    throw new ApiError(response.status, detail);
  }

  if (response.status === 204) {
    return undefined as unknown as T;
  }

  return response.json() as Promise<T>;
}

export const api = {
  setAccessToken(token: string | null) {
    accessToken = token;
  },
  setOnUnauthorized(cb: (() => void) | null) {
    onUnauthorized = cb;
  },
  bootstrapSession(payload?: {
    access_token?: string | null;
    user_id?: string;
    email?: string;
    full_name?: string;
  }) {
    return request("/auth/session/supabase", {
      method: "POST",
      body: JSON.stringify(
        payload ?? {
          access_token: accessToken,
          user_id: DEMO_USER_ID,
          email: "alice@example.com",
          full_name: "Alice",
        },
      ),
    });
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
  createInvite(inviteeEmail: string) {
    return request<{ code: string; invitee_email: string; expires_at: string }>("/pair-invites", {
      method: "POST",
      body: JSON.stringify({ invitee_email: inviteeEmail }),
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
  createMemory(payload: {
    text?: string;
    happened_at?: string;
    latitude?: number;
    longitude?: number;
    media?: Array<{ storage_path: string; media_type: "photo" | "video"; thumbnail_path?: string | null }>;
  }) {
    return request<Memory>("/memories", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  getDashboard() {
    return request<Dashboard>("/dashboard");
  },
  getDailyQuestion() {
    return request<DailyQuestion>("/daily-question/today");
  },
  listBucketItems() {
    return request<BucketItem[]>("/bucket-list");
  },

  // F3.1 — Daily Question
  answerDailyQuestion(instanceId: string, answer: string) {
    return request(`/daily-question/${instanceId}/answer`, {
      method: "POST",
      body: JSON.stringify({ answer }),
    });
  },
  getDailyResults(instanceId: string) {
    return request<DailyQuestionResults>(`/daily-question/${instanceId}/results`);
  },

  // F3.2 — Bucket List CRUD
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
  deleteBucketItem(id: string) {
    return request<{ message: string }>(`/bucket-list/${id}`, {
      method: "DELETE",
    });
  },

  // F4.1 — Future Capsules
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
    return request<FutureCapsule>(`/future-capsules/${id}/unlock`);
  },

  // F4.2 — Special Dates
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

  // F2.1 — Upload Presign
  createUploadPresign(data: UploadPresignRequest) {
    return request<UploadPresignResponse>("/uploads/presign", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  // Memory detail + comments
  getMemory(id: string) {
    return request<Memory>(`/memories/${id}`);
  },
  deleteMemory(id: string) {
    return request<void>(`/memories/${id}`, { method: "DELETE" });
  },
  addComment(memoryId: string, body: string) {
    return request<MemoryComment>(`/memories/${memoryId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  },
  addMemoryMedia(
    memoryId: string,
    media: Array<{ storage_path: string; media_type: "photo" | "video"; thumbnail_path?: string | null }>,
  ) {
    return request<Memory>(`/memories/${memoryId}/media`, {
      method: "POST",
      body: JSON.stringify({ media }),
    });
  },
  deleteMemoryMedia(memoryId: string, mediaId: string) {
    return request<{ message: string }>(`/memories/${memoryId}/media/${mediaId}`, {
      method: "DELETE",
    });
  },

  // Memory Map
  getMemoryMap() {
    return request<MemoryMapPoint[]>("/memories/map");
  },

  // Couple update
  updateCouple(data: CoupleUpdate) {
    return request<Couple>("/couple", {
      method: "PATCH",
      body: JSON.stringify(data),
    });
  },

  // Nudge
  sendNudge() {
    return request<NudgeResponse>("/nudges/think-of-you", { method: "POST" });
  },

  // Device token (F3.4)
  registerDevice(data: DeviceTokenRequest) {
    return request<DeviceTokenResponse>("/devices", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
};
