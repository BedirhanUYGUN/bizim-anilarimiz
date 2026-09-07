-- 0001_baseline.sql
--
-- Bizim Anilarimiz -- kendi sunucumuzdaki PostgreSQL icin temel sema.
--
-- Bu dosya elle yazilmadi: Supabase'deki 22 migration (01..22) gercek bir
-- PostgreSQL 17 uzerinde sirayla kosturuldu, sonra Supabase'e ozgu katmanlar
-- (RLS policy'leri, auth/storage/cron/net/vault semalari) kaldirilip yerlerine
-- kendi kullanici ve oturum tablolarimiz kondu. Sonuc pg_dump ile alindi.
-- Boylece sema, canlida calisan semayla birebir ayni yapiyi tasir.
--
-- Supabase'den farklar ve gerekceleri:
--   * RLS policy'leri yok -- veritabanina yalnizca backend baglanir; yetki
--     kararlari StoreProtocol icindeki couple_id kapsam kontrolleriyle verilir.
--     (Policy'lerin dayandigi auth.uid() Supabase'e ozgu idi.)
--   * public.users + refresh_tokens + auth_email_tokens eklendi; profiles.id
--     artik auth.users yerine public.users'a bagli (ayni UUID).
--   * cleanup_orphan_storage() kaldirildi -- sahipsiz dosya temizligi artik
--     uygulama katmaninda (scheduler -> /internal/maintenance/orphan-storage).
--   * pg_cron / pg_net zamanlamalari kaldirildi -- scheduler container'i devraldi.

create extension if not exists pgcrypto;

--
--

--
--

--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

--
-- Name: auth_token_purpose; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.auth_token_purpose AS ENUM (
    'verify_email',
    'password_reset'
);

--
-- Name: bucket_item_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.bucket_item_status AS ENUM (
    'planned',
    'completed',
    'archived'
);

--
-- Name: bucket_item_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.bucket_item_type AS ENUM (
    'place',
    'activity'
);

--
-- Name: capsule_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.capsule_status AS ENUM (
    'locked',
    'available',
    'opened'
);

--
-- Name: couple_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.couple_status AS ENUM (
    'pending',
    'active',
    'archived'
);

--
-- Name: media_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.media_type AS ENUM (
    'photo',
    'video'
);

--
-- Name: notification_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.notification_type AS ENUM (
    'nostalgia',
    'think_of_you',
    'capsule',
    'memory_activity',
    'bucket_activity',
    'capsule_available',
    'capsule_ready'
);

--
-- Name: bucket_completion_has_photo(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.bucket_completion_has_photo() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if not exists (
    select 1
    from public.memory_media mm
    where mm.memory_id = new.proof_memory_id
      and mm.media_type = 'photo'
  ) then
    raise exception 'Bucket list completion requires a proof photo.';
  end if;

  if not exists (
    select 1
    from public.bucket_list_items bli
    join public.memories m on m.id = new.proof_memory_id
    where bli.id = new.bucket_item_id
      and bli.couple_id = m.couple_id
  ) then
    raise exception 'Proof memory must belong to the same couple.';
  end if;

  update public.bucket_list_items
  set status = 'completed'
  where id = new.bucket_item_id;

  return new;
end;
$$;

--
-- Name: bucket_completion_reset_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.bucket_completion_reset_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  update public.bucket_list_items
  set status = 'planned'
  where id = old.bucket_item_id;

  return old;
end;
$$;

--
-- Name: cleanup_expired_pair_invites(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cleanup_expired_pair_invites(retention_days integer DEFAULT 7) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare
  deleted_count integer := 0;
begin
  delete from public.pair_invites
  where accepted_by_profile_id is null
    and expires_at < timezone('utc', now()) - make_interval(days => retention_days);

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

--
-- Name: FUNCTION cleanup_expired_pair_invites(retention_days integer); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.cleanup_expired_pair_invites(retention_days integer) IS 'Removes unaccepted pair_invites that expired more than retention_days ago. Run via pg_cron.';

--
-- Name: enforce_couple_max_active_members(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_couple_max_active_members() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare
  active_count integer;
  target_couple uuid;
begin
  if tg_op = 'DELETE' then
    return old;
  end if;

  -- INSERT veya UPDATE: yeni satırdaki couple_id için aktif üye sayısını hesapla.
  target_couple := new.couple_id;

  select count(*) into active_count
  from public.couple_members
  where couple_id = target_couple
    and left_at is null
    and (tg_op = 'INSERT' or id <> new.id);

  -- Yeni satır da aktifse +1
  if new.left_at is null then
    active_count := active_count + 1;
  end if;

  if active_count > 2 then
    raise exception 'Bir couple en fazla 2 aktif üyeye sahip olabilir (couple_id=%).', target_couple
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

--
-- Name: queue_nostalgia_notifications(date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.queue_nostalgia_notifications(run_date date DEFAULT CURRENT_DATE) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare
  inserted_count integer := 0;
begin
  insert into public.notifications_log (
    couple_id,
    recipient_profile_id,
    type,
    title,
    body,
    related_memory_id,
    dedupe_key
  )
  select
    m.couple_id,
    cm.profile_id,
    'nostalgia',
    'Bir yıl önce bugün',
    coalesce(m.body, 'Geçen yıl bu günü tekrar hatırla.'),
    m.id,
    concat('nostalgia:', m.id, ':', cm.profile_id, ':', run_date::text)
  from public.memories m
  join public.couple_members cm on cm.couple_id = m.couple_id and cm.left_at is null
  join public.profiles p on p.id = cm.profile_id
  where m.happened_at::date = (run_date - interval '1 year')::date
    and p.notification_enabled is true
    and p.notify_nostalgia is true
  on conflict (dedupe_key) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

--
-- Name: FUNCTION queue_nostalgia_notifications(run_date date); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.queue_nostalgia_notifications(run_date date) IS 'Queues one-year anniversary memory notifications with dedupe protection.';

--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

--
-- Name: unlock_due_future_capsules(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.unlock_due_future_capsules(run_ts timestamp with time zone DEFAULT timezone('utc'::text, now())) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare
  updated_count integer := 0;
begin
  with due_capsules as (
    update public.future_capsules
    set status = 'available'
    where status = 'locked'
      and open_at <= run_ts
    returning id, couple_id, created_by_profile_id
  ), inserted_notifications as (
    insert into public.notifications_log (
      couple_id,
      recipient_profile_id,
      type,
      title,
      body,
      dedupe_key
    )
    select
      d.couple_id,
      cm.profile_id,
      'capsule_ready',
      'Zaman kapsülün açıldı',
      'Birlikte saklandığınız zaman kapsülü artık açılabilir. Hemen göz at.',
      concat('capsule_ready:', d.id, ':', cm.profile_id)
    from due_capsules d
    join public.couple_members cm on cm.couple_id = d.couple_id
      and cm.left_at is null
    join public.profiles p on p.id = cm.profile_id
    where p.notification_enabled is true
      and p.notify_capsules is true
    on conflict (dedupe_key) do nothing
    returning id
  )
  select count(*) into updated_count from inserted_notifications;

  return updated_count;
end;
$$;

--
-- Name: FUNCTION unlock_due_future_capsules(run_ts timestamp with time zone); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.unlock_due_future_capsules(run_ts timestamp with time zone) IS 'Süresi gelen kilitli kapsülleri available yapar ve her iki couple üyesine (oluşturan dahil) capsule_ready bildirimi kuyruğa ekler. dedupe_key ile tekrar üretim engellenir.';

--
-- Name: auth_email_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_email_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    purpose public.auth_token_purpose NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: TABLE auth_email_tokens; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.auth_email_tokens IS 'E-posta doğrulama ve şifre sıfırlama tokenları. Yalnızca SHA-256 özeti saklanır.';

--
-- Name: bucket_list_completions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bucket_list_completions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bucket_item_id uuid NOT NULL,
    completed_by_profile_id uuid NOT NULL,
    proof_memory_id uuid NOT NULL,
    completed_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: bucket_list_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bucket_list_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    couple_id uuid NOT NULL,
    created_by_profile_id uuid NOT NULL,
    type public.bucket_item_type NOT NULL,
    title text NOT NULL,
    description text,
    target_date date,
    status public.bucket_item_status DEFAULT 'planned'::public.bucket_item_status NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    latitude numeric(9,6),
    longitude numeric(9,6),
    CONSTRAINT bucket_list_items_location_consistent CHECK ((((latitude IS NULL) AND (longitude IS NULL)) OR ((latitude IS NOT NULL) AND (longitude IS NOT NULL))))
);

--
-- Name: couple_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.couple_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    couple_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    left_at timestamp with time zone,
    joined_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: couples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.couples (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    status public.couple_status DEFAULT 'active'::public.couple_status NOT NULL,
    relationship_start_date date,
    anniversary_date date,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: device_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    token text NOT NULL,
    platform text NOT NULL,
    app_version text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT device_tokens_platform_check CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text, 'web'::text])))
);

--
-- Name: future_capsules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.future_capsules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    couple_id uuid NOT NULL,
    created_by_profile_id uuid NOT NULL,
    title text NOT NULL,
    encrypted_payload text NOT NULL,
    media_path text,
    open_at timestamp with time zone NOT NULL,
    status public.capsule_status DEFAULT 'locked'::public.capsule_status NOT NULL,
    opened_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: memories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    couple_id uuid,
    author_profile_id uuid NOT NULL,
    body text,
    happened_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    latitude numeric(9,6),
    longitude numeric(9,6),
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    owner_profile_id uuid NOT NULL,
    CONSTRAINT memories_location_pair_chk CHECK ((((latitude IS NULL) AND (longitude IS NULL)) OR ((latitude IS NOT NULL) AND (longitude IS NOT NULL))))
);

--
-- Name: memory_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memory_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    memory_id uuid NOT NULL,
    author_profile_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: memory_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memory_media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    memory_id uuid NOT NULL,
    storage_path text NOT NULL,
    media_type public.media_type NOT NULL,
    thumbnail_path text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: notifications_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    couple_id uuid NOT NULL,
    recipient_profile_id uuid NOT NULL,
    type public.notification_type NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    related_memory_id uuid,
    dedupe_key text,
    delivered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: pair_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pair_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    created_by_profile_id uuid NOT NULL,
    accepted_by_profile_id uuid,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    invitee_email text,
    attach_existing_memories boolean DEFAULT false NOT NULL
);

--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    email text,
    full_name text,
    avatar_url text,
    timezone text DEFAULT 'Europe/Istanbul'::text NOT NULL,
    notification_enabled boolean DEFAULT true NOT NULL,
    notify_nostalgia boolean DEFAULT true NOT NULL,
    notify_capsules boolean DEFAULT true NOT NULL,
    notify_memory_activity boolean DEFAULT true NOT NULL,
    notify_bucket_activity boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: refresh_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.refresh_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    replaced_by uuid,
    user_agent text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

--
-- Name: TABLE refresh_tokens; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.refresh_tokens IS 'Döndürülen refresh tokenlar. Yalnızca SHA-256 özeti saklanır.';

--
-- Name: special_dates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.special_dates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    couple_id uuid NOT NULL,
    title text NOT NULL,
    event_date date NOT NULL,
    category text DEFAULT 'special'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT special_dates_category_check CHECK ((category = ANY (ARRAY['anniversary'::text, 'birthday'::text, 'special'::text])))
);

--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    password_hash text NOT NULL,
    email_verified_at timestamp with time zone,
    disabled_at timestamp with time zone,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT users_email_not_blank CHECK ((length(btrim(email)) > 0))
);

--
-- Name: TABLE users; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.users IS 'Kimlik doğrulama kayıtları. profiles.id ile bire bir eşleşir (aynı UUID).';

--
-- Name: auth_email_tokens auth_email_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_email_tokens
    ADD CONSTRAINT auth_email_tokens_pkey PRIMARY KEY (id);

--
-- Name: auth_email_tokens auth_email_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_email_tokens
    ADD CONSTRAINT auth_email_tokens_token_hash_key UNIQUE (token_hash);

--
-- Name: bucket_list_completions bucket_list_completions_bucket_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bucket_list_completions
    ADD CONSTRAINT bucket_list_completions_bucket_item_id_key UNIQUE (bucket_item_id);

--
-- Name: bucket_list_completions bucket_list_completions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bucket_list_completions
    ADD CONSTRAINT bucket_list_completions_pkey PRIMARY KEY (id);

--
-- Name: bucket_list_items bucket_list_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bucket_list_items
    ADD CONSTRAINT bucket_list_items_pkey PRIMARY KEY (id);

--
-- Name: couple_members couple_members_couple_id_profile_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.couple_members
    ADD CONSTRAINT couple_members_couple_id_profile_id_key UNIQUE (couple_id, profile_id);

--
-- Name: couple_members couple_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.couple_members
    ADD CONSTRAINT couple_members_pkey PRIMARY KEY (id);

--
-- Name: couples couples_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.couples
    ADD CONSTRAINT couples_pkey PRIMARY KEY (id);

--
-- Name: device_tokens device_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_tokens
    ADD CONSTRAINT device_tokens_pkey PRIMARY KEY (id);

--
-- Name: device_tokens device_tokens_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_tokens
    ADD CONSTRAINT device_tokens_token_key UNIQUE (token);

--
-- Name: future_capsules future_capsules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.future_capsules
    ADD CONSTRAINT future_capsules_pkey PRIMARY KEY (id);

--
-- Name: memories memories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_pkey PRIMARY KEY (id);

--
-- Name: memory_comments memory_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memory_comments
    ADD CONSTRAINT memory_comments_pkey PRIMARY KEY (id);

--
-- Name: memory_media memory_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memory_media
    ADD CONSTRAINT memory_media_pkey PRIMARY KEY (id);

--
-- Name: notifications_log notifications_log_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications_log
    ADD CONSTRAINT notifications_log_dedupe_key_key UNIQUE (dedupe_key);

--
-- Name: notifications_log notifications_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications_log
    ADD CONSTRAINT notifications_log_pkey PRIMARY KEY (id);

--
-- Name: pair_invites pair_invites_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pair_invites
    ADD CONSTRAINT pair_invites_code_key UNIQUE (code);

--
-- Name: pair_invites pair_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pair_invites
    ADD CONSTRAINT pair_invites_pkey PRIMARY KEY (id);

--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

--
-- Name: refresh_tokens refresh_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT refresh_tokens_pkey PRIMARY KEY (id);

--
-- Name: refresh_tokens refresh_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT refresh_tokens_token_hash_key UNIQUE (token_hash);

--
-- Name: special_dates special_dates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.special_dates
    ADD CONSTRAINT special_dates_pkey PRIMARY KEY (id);

--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

--
-- Name: idx_auth_email_tokens_user_purpose; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_auth_email_tokens_user_purpose ON public.auth_email_tokens USING btree (user_id, purpose, created_at DESC);

--
-- Name: idx_bucket_items_couple_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bucket_items_couple_status ON public.bucket_list_items USING btree (couple_id, status);

--
-- Name: idx_capsules_couple_open_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_capsules_couple_open_at ON public.future_capsules USING btree (couple_id, open_at);

--
-- Name: idx_couple_members_active_profile; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_couple_members_active_profile ON public.couple_members USING btree (profile_id) WHERE (left_at IS NULL);

--
-- Name: idx_couple_members_couple_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_couple_members_couple_id ON public.couple_members USING btree (couple_id);

--
-- Name: idx_memories_author_profile; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memories_author_profile ON public.memories USING btree (author_profile_id, happened_at DESC);

--
-- Name: idx_memories_couple_happened_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memories_couple_happened_at ON public.memories USING btree (couple_id, happened_at DESC);

--
-- Name: idx_memories_owner_solo_happened_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memories_owner_solo_happened_at ON public.memories USING btree (owner_profile_id, happened_at DESC) WHERE (couple_id IS NULL);

--
-- Name: idx_memory_comments_memory_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memory_comments_memory_id ON public.memory_comments USING btree (memory_id);

--
-- Name: idx_memory_media_memory_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memory_media_memory_id ON public.memory_media USING btree (memory_id);

--
-- Name: idx_notifications_couple_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_couple_id ON public.notifications_log USING btree (couple_id, created_at DESC);

--
-- Name: idx_notifications_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_pending ON public.notifications_log USING btree (created_at) WHERE (delivered_at IS NULL);

--
-- Name: idx_notifications_recipient_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_recipient_created_at ON public.notifications_log USING btree (recipient_profile_id, created_at DESC);

--
-- Name: idx_pair_invites_invitee_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pair_invites_invitee_active ON public.pair_invites USING btree (invitee_email, expires_at DESC) WHERE (accepted_by_profile_id IS NULL);

--
-- Name: idx_pair_invites_one_active_per_creator; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_pair_invites_one_active_per_creator ON public.pair_invites USING btree (created_by_profile_id) WHERE (accepted_by_profile_id IS NULL);

--
-- Name: idx_refresh_tokens_expired; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refresh_tokens_expired ON public.refresh_tokens USING btree (expires_at) WHERE (revoked_at IS NULL);

--
-- Name: idx_refresh_tokens_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refresh_tokens_user ON public.refresh_tokens USING btree (user_id, expires_at DESC);

--
-- Name: idx_special_dates_couple_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_special_dates_couple_event ON public.special_dates USING btree (couple_id, event_date);

--
-- Name: users_email_lower_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_email_lower_key ON public.users USING btree (lower(email));

--
-- Name: bucket_list_completions trg_bucket_completion_has_photo; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_bucket_completion_has_photo BEFORE INSERT ON public.bucket_list_completions FOR EACH ROW EXECUTE FUNCTION public.bucket_completion_has_photo();

--
-- Name: bucket_list_completions trg_bucket_completion_reset_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_bucket_completion_reset_status AFTER DELETE ON public.bucket_list_completions FOR EACH ROW EXECUTE FUNCTION public.bucket_completion_reset_status();

--
-- Name: bucket_list_items trg_bucket_items_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_bucket_items_updated_at BEFORE UPDATE ON public.bucket_list_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

--
-- Name: couple_members trg_couple_members_max_active; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_couple_members_max_active BEFORE INSERT OR UPDATE ON public.couple_members FOR EACH ROW EXECUTE FUNCTION public.enforce_couple_max_active_members();

--
-- Name: couples trg_couples_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_couples_updated_at BEFORE UPDATE ON public.couples FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

--
-- Name: device_tokens trg_device_tokens_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_device_tokens_updated_at BEFORE UPDATE ON public.device_tokens FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

--
-- Name: future_capsules trg_future_capsules_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_future_capsules_updated_at BEFORE UPDATE ON public.future_capsules FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

--
-- Name: memories trg_memories_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_memories_updated_at BEFORE UPDATE ON public.memories FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

--
-- Name: profiles trg_profiles_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

--
-- Name: special_dates trg_special_dates_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_special_dates_updated_at BEFORE UPDATE ON public.special_dates FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

--
-- Name: users trg_users_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

--
-- Name: auth_email_tokens auth_email_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_email_tokens
    ADD CONSTRAINT auth_email_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: bucket_list_completions bucket_list_completions_bucket_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bucket_list_completions
    ADD CONSTRAINT bucket_list_completions_bucket_item_id_fkey FOREIGN KEY (bucket_item_id) REFERENCES public.bucket_list_items(id) ON DELETE CASCADE;

--
-- Name: bucket_list_completions bucket_list_completions_completed_by_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bucket_list_completions
    ADD CONSTRAINT bucket_list_completions_completed_by_profile_id_fkey FOREIGN KEY (completed_by_profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: bucket_list_completions bucket_list_completions_proof_memory_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bucket_list_completions
    ADD CONSTRAINT bucket_list_completions_proof_memory_id_fkey FOREIGN KEY (proof_memory_id) REFERENCES public.memories(id) ON DELETE RESTRICT;

--
-- Name: bucket_list_items bucket_list_items_couple_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bucket_list_items
    ADD CONSTRAINT bucket_list_items_couple_id_fkey FOREIGN KEY (couple_id) REFERENCES public.couples(id) ON DELETE CASCADE;

--
-- Name: bucket_list_items bucket_list_items_created_by_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bucket_list_items
    ADD CONSTRAINT bucket_list_items_created_by_profile_id_fkey FOREIGN KEY (created_by_profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: couple_members couple_members_couple_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.couple_members
    ADD CONSTRAINT couple_members_couple_id_fkey FOREIGN KEY (couple_id) REFERENCES public.couples(id) ON DELETE CASCADE;

--
-- Name: couple_members couple_members_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.couple_members
    ADD CONSTRAINT couple_members_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: device_tokens device_tokens_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_tokens
    ADD CONSTRAINT device_tokens_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: future_capsules future_capsules_couple_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.future_capsules
    ADD CONSTRAINT future_capsules_couple_id_fkey FOREIGN KEY (couple_id) REFERENCES public.couples(id) ON DELETE CASCADE;

--
-- Name: future_capsules future_capsules_created_by_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.future_capsules
    ADD CONSTRAINT future_capsules_created_by_profile_id_fkey FOREIGN KEY (created_by_profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: memories memories_author_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_author_profile_id_fkey FOREIGN KEY (author_profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: memories memories_couple_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_couple_id_fkey FOREIGN KEY (couple_id) REFERENCES public.couples(id) ON DELETE CASCADE;

--
-- Name: memories memories_owner_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_owner_profile_id_fkey FOREIGN KEY (owner_profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: memory_comments memory_comments_author_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memory_comments
    ADD CONSTRAINT memory_comments_author_profile_id_fkey FOREIGN KEY (author_profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: memory_comments memory_comments_memory_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memory_comments
    ADD CONSTRAINT memory_comments_memory_id_fkey FOREIGN KEY (memory_id) REFERENCES public.memories(id) ON DELETE CASCADE;

--
-- Name: memory_media memory_media_memory_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memory_media
    ADD CONSTRAINT memory_media_memory_id_fkey FOREIGN KEY (memory_id) REFERENCES public.memories(id) ON DELETE CASCADE;

--
-- Name: notifications_log notifications_log_couple_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications_log
    ADD CONSTRAINT notifications_log_couple_id_fkey FOREIGN KEY (couple_id) REFERENCES public.couples(id) ON DELETE CASCADE;

--
-- Name: notifications_log notifications_log_recipient_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications_log
    ADD CONSTRAINT notifications_log_recipient_profile_id_fkey FOREIGN KEY (recipient_profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: notifications_log notifications_log_related_memory_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications_log
    ADD CONSTRAINT notifications_log_related_memory_id_fkey FOREIGN KEY (related_memory_id) REFERENCES public.memories(id) ON DELETE CASCADE;

--
-- Name: pair_invites pair_invites_accepted_by_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pair_invites
    ADD CONSTRAINT pair_invites_accepted_by_profile_id_fkey FOREIGN KEY (accepted_by_profile_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

--
-- Name: pair_invites pair_invites_created_by_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pair_invites
    ADD CONSTRAINT pair_invites_created_by_profile_id_fkey FOREIGN KEY (created_by_profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: refresh_tokens refresh_tokens_replaced_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT refresh_tokens_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES public.refresh_tokens(id) ON DELETE SET NULL;

--
-- Name: refresh_tokens refresh_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refresh_tokens
    ADD CONSTRAINT refresh_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: special_dates special_dates_couple_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.special_dates
    ADD CONSTRAINT special_dates_couple_id_fkey FOREIGN KEY (couple_id) REFERENCES public.couples(id) ON DELETE CASCADE;

--
--
