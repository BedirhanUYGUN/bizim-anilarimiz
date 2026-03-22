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
  UploadPresignRequest,
  UploadPresignResponse,
} from "../types/api";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://127.0.0.1:8000";
export const DEMO_USER_ID = "demo-alice";
let accessToken = process.env.EXPO_PUBLIC_SUPABASE_ACCESS_TOKEN ?? null;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : { "X-User-Id": DEMO_USER_ID }),
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || "Request failed");
  }

  return response.json() as Promise<T>;
}

export const api = {
  setAccessToken(token: string | null) {
    accessToken = token;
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
  createInvite() {
    return request<{ code: string; expires_at: string }>("/pair-invites", { method: "POST" });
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
  addComment(memoryId: string, body: string) {
    return request<MemoryComment>(`/memories/${memoryId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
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
