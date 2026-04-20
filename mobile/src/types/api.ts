export type MemoryMedia = {
  id: string;
  storage_path: string;
  media_type: "photo" | "video";
  thumbnail_path?: string | null;
  url: string | null;
  thumbnail_url: string | null;
  created_at: string;
};

export type MemoryComment = {
  id: string;
  memory_id: string;
  author_id: string;
  body: string;
  created_at: string;
};

export type Memory = {
  id: string;
  couple_id: string;
  author_id: string;
  text?: string | null;
  happened_at: string;
  latitude?: number | null;
  longitude?: number | null;
  media: MemoryMedia[];
  comments: MemoryComment[];
  created_at: string;
  updated_at: string;
};

export type Dashboard = {
  couple_id: string;
  relationship_counter?: {
    years: number;
    days: number;
    hours: number;
  } | null;
  next_countdowns: Array<{
    title: string;
    event_date: string;
    days_until: number;
    category: string;
  }>;
  last_memory_preview?: string | null;
  notifications: Array<{
    id: string;
    type: string;
    title: string;
    body: string;
    created_at: string;
  }>;
};

export type Couple = {
  id: string;
  status: "pending" | "active" | "archived";
  relationship_start_date?: string | null;
  members: Array<{
    id: string;
    full_name?: string | null;
    avatar_url?: string | null;
    timezone: string;
  }>;
};

export type DailyQuestion = {
  instance_id: string;
  prompt: string;
  prompt_date: string;
  answered_by_me: boolean;
  answered_by_partner: boolean;
};

export type BucketItem = {
  id: string;
  couple_id: string;
  type: "place" | "activity";
  title: string;
  description?: string | null;
  target_date?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  status: "planned" | "completed" | "archived";
  proof_memory_id?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
};

// F3.1
export type DailyQuestionResults = {
  instance_id: string;
  prompt: string;
  reveal: boolean;
  my_answer: string | null;
  partner_answer: string | null;
};

// F3.2
export type BucketItemCreate = {
  type: "place" | "activity";
  title: string;
  description?: string | null;
  target_date?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

export type BucketItemUpdate = {
  title?: string;
  description?: string | null;
  target_date?: string | null;
  status?: "planned" | "archived";
  latitude?: number | null;
  longitude?: number | null;
};

// F4.2
export type SpecialDate = {
  id: string;
  title: string;
  event_date: string;
  category: string;
  created_at: string;
};

export type SpecialDateCreate = {
  title: string;
  event_date: string;
  category?: string;
};

export type SpecialDateUpdate = {
  title?: string;
  event_date?: string;
  category?: string;
};

// F4.1
export type FutureCapsule = {
  id: string;
  title: string;
  open_at: string;
  status: "locked" | "available" | "opened";
  media_path: string | null;
  unlocked_payload: string | null;
  created_at: string;
};

export type CapsuleCreate = {
  title: string;
  encrypted_payload: string;
  open_at: string;
  media_path?: string | null;
};

// F2.1
export type UploadPresignRequest = {
  file_name: string;
  content_type: string;
  folder: "memories" | "avatars" | "capsules" | "bucket-proofs";
  content_length?: number;
};

export type UploadPresignResponse = {
  upload_url: string;
  storage_path: string;
  bucket?: string | null;
  token?: string | null;
  expires_in_seconds: number;
};

// Profile
export type Profile = {
  id: string;
  email?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  timezone: string;
  notification_enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type ProfileUpdate = {
  full_name?: string | null;
  avatar_url?: string | null;
  timezone?: string | null;
  notification_enabled?: boolean | null;
};

// Memory Map
export type MemoryMapPoint = {
  memory_id: string;
  latitude: number;
  longitude: number;
  caption?: string | null;
  happened_at: string;
};

// Nudge
export type NudgeResponse = {
  id: string;
  type: string;
  title: string;
  body: string;
  created_at: string;
};

// Pair Invite
export type PairInviteCreate = {
  invitee_email: string;
};

export type PairInviteRecover = {
  email: string;
};

export type PairInviteRecoverResponse = {
  code: string;
  expires_at: string;
};

// Couple Update
export type CoupleUpdate = {
  relationship_start_date?: string | null;
};

// Device Token (F3.4)
export type DeviceTokenRequest = {
  token: string;
  platform: "ios" | "android" | "web";
  app_version?: string | null;
};

export type DeviceTokenResponse = {
  id: string;
  token: string;
  platform: string;
  app_version?: string | null;
  created_at: string;
};

