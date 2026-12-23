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

export type MemoryMediaFilter = "photo" | "video" | "note";
export type MemoryListFilters = { q?: string; media_type?: MemoryMediaFilter };

export type Memory = {
  id: string;
  couple_id?: string | null;
  owner_id?: string | null;
  author_id: string;
  text?: string | null;
  happened_at: string;
  latitude?: number | null;
  longitude?: number | null;
  media: MemoryMedia[];
  comments: MemoryComment[];
  created_at: string;
  updated_at: string;
  /** Ayrılınan bağlantıdan kalan, yalnız yazarının gördüğü salt okunur anı. Eski sunucu göndermez. */
  archived?: boolean;
};

export type MemoryMediaInput = {
  storage_path: string;
  media_type: "photo" | "video";
  thumbnail_path?: string | null;
};

export type MemoryCreate = {
  text?: string;
  happened_at?: string;
  latitude?: number;
  longitude?: number;
  media?: MemoryMediaInput[];
  client_operation_id?: string;
};

export type MemoryMediaAppendRequest = {
  media: MemoryMediaInput[];
  client_operation_id?: string;
};

// Backend Pydantic `NotificationType` Literal ile birebir senkron
// (kaynak: backend/app/schemas/common.py).
export type NotificationType =
  | "nostalgia"
  | "think_of_you"
  | "capsule"
  | "capsule_available"
  | "capsule_ready"
  | "memory_activity"
  | "bucket_activity";

export type NotificationLog = {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  created_at: string;
};

export type RelationshipCounter = {
  years: number;
  months: number;      // kalan tam ay (0-11)
  days: number;        // kalan gün (yıl ve ay çıkarıldıktan sonra)
  total_days: number;  // toplam gün sayısı
  hours: number;       // toplam saat
};

export type Dashboard = {
  couple_id: string | null;
  relationship_counter?: RelationshipCounter | null;
  next_countdowns: {
    title: string;
    event_date: string;
    days_until: number;
    category: SpecialDateCategory;
    next_occurrence_date?: string | null;
  }[];
  last_memory_preview?: string | null;
  notifications: NotificationLog[];
};

// D-007: Couple yanıtındaki üyeler artık `PublicCoupleMember` shape'i
// (sadece public alanlar: id, full_name, avatar_url, timezone, joined_at).
// Email, notification preferences vb. partner için ifşa edilmez.
export type PublicCoupleMember = {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  timezone: string | null;
  joined_at: string | null; // ISO datetime
};

export type Couple = {
  id: string;
  status: "pending" | "active" | "archived";
  relationship_start_date: string | null;
  // D-008: backend `CoupleResponse` create/update timestampleri da döndürür.
  created_at: string;
  updated_at: string;
  members: PublicCoupleMember[];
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
  // Couple üyelerinden hangisinin oluşturduğu — kart üzerinde avatar gösterimi için
  created_by: string;
  proof_memory_id?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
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
  type?: "place" | "activity";
  title?: string;
  description?: string | null;
  target_date?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

// F4.2
export type SpecialDateCategory = "anniversary" | "birthday" | "special";

export type SpecialDate = {
  id: string;
  title: string;
  event_date: string;
  category: SpecialDateCategory;
  created_at: string;
};

export type SpecialDateCreate = {
  title: string;
  event_date: string;
  category?: SpecialDateCategory;
};

export type SpecialDateUpdate = {
  title?: string;
  event_date?: string;
  category?: SpecialDateCategory;
};

// F4.1
export type FutureCapsule = {
  id: string;
  // Kilitli kapsülde oluşturan değilse null (backend maskeleme, Karar 1).
  title: string | null;
  open_at: string; // UTC ISO datetime (çıkışta); gün bazlı gösterim için tz dönüşümü gerekir
  status: "locked" | "available" | "opened";
  media_path: string | null;
  // Kapsül açıldıktan sonra dolu, kilitliyken null. Backend "payload" alanı.
  payload: string | null;
  // Kimin oluşturduğu — creator-only aksiyon gating için (Karar 5).
  created_by_profile_id: string;
  created_at: string;
};

export type CapsuleCreate = {
  title: string;
  payload: string;
  // Gün string'i: "YYYY-MM-DD". Backend oluşturanın timezone'unda 00:00'e çevirir.
  open_at: string;
  media_path?: string | null;
};

export type FutureCapsuleUpdate = {
  title?: string;
  // Gün string'i: "YYYY-MM-DD". Backend oluşturanın timezone'unda 00:00'e çevirir.
  open_at?: string;
  media_path?: string | null;
};

// F2.1
export type UploadPresignRequest = {
  file_name: string;
  content_type: string;
  folder: "memories" | "avatars" | "capsules" | "bucket-proofs";
  content_length: number;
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
  notify_nostalgia: boolean;
  notify_capsules: boolean;
  notify_memory_activity: boolean;
  notify_bucket_activity: boolean;
  created_at: string;
  updated_at: string;
};

export type ProfileUpdate = {
  full_name?: string | null;
  avatar_url?: string | null;
  timezone?: string | null;
  notification_enabled?: boolean | null;
  notify_nostalgia?: boolean | null;
  notify_capsules?: boolean | null;
  notify_memory_activity?: boolean | null;
  notify_bucket_activity?: boolean | null;
};

export type MemoryUpdate = {
  text?: string | null;
  happened_at?: string;
  latitude?: number | null;
  longitude?: number | null;
};

// Memory Map
export type MemoryMapPoint = {
  memory_id: string;
  latitude: number;
  longitude: number;
  caption?: string | null;
  happened_at: string;
};

// Nudge — backend `NudgeResponse.type` şu an serbest string (örn. "think_of_you").
// Notification logu kayda geçtiğinde `NotificationType` ile birleşebilir.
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
  attach_existing_memories?: boolean;
};

// D-006: Backend `PairInviteResponse` ile birebir.
// `attach_existing_memories` Faz 2'de eklendi — solo anıların couple'a
// iliştirilmesi opt-in olduğu için davet kaydında saklanır.
export type PairInviteResponse = {
  id: string;
  code: string;
  invitee_email: string | null;
  attach_existing_memories: boolean;
  expires_at: string;
  created_at: string;
};

// Kayıt / giriş / token yenileme yanıtı.
export type SessionResponse = {
  user_id: string;
  email: string | null;
  profile_completed: boolean;
  created_at: string;
  auth_mode: "password" | "development-fallback";
  access_token: string;
  refresh_token: string;
  token_type: string;
  /** Access token'ın kaç saniye geçerli olduğu. */
  expires_in: number;
  email_verified: boolean;
  /** Sunucu e-posta doğrulamasını zorunlu tutuyor mu? */
  verification_required: boolean;
};

/**
 * Taşınan bir hesabın sahiplenme ekranına gösterilecek bilgi.
 *
 * Supabase'den taşınan hesapların parolaları getirilemedi; kullanıcı bir kez
 * yeni parola belirler. Cihazın bu hesaba kayıtlı olması kimlik kanıtıdır.
 */
export type ClaimChallenge = {
  claim_token: string;
  masked_email: string;
  full_name: string | null;
  expires_in: number;
};

/** Şifre sıfırlama, e-posta doğrulama ve çıkış uçlarının yanıtı. */
export type MessageResponse = {
  message: string;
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
  // Sadece "archived" — bağlantıyı kes akışı için.
  status?: "archived";
};

// Couple restore (D3)
export type RestorableReason = "no_archived_couple" | "partner_re_paired" | "self_re_paired";

export type RestoreRequest = {
  direction: "incoming" | "outgoing";
  status: "pending" | "declined";
  created_at: string;
  expires_at: string;
  retry_after: string | null;
};

export type RestorableCouple = {
  restorable: boolean;
  archived_couple_id: string | null;
  partner: PublicCoupleMember | null;
  archived_at: string | null;
  reason: RestorableReason | null;
  /** true ise bağlantı ancak karşı tarafın onayıyla açılır. */
  requires_consent: boolean;
  request: RestoreRequest | null;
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
