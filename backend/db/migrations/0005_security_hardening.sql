-- 0005_security_hardening.sql
--
-- Yalnızca ekleme: mevcut satırlar değişmez. Sabit varsayılanlı kolon tabloyu
-- yeniden yazmaz; yeni tablolar boş başladığı için indeksler anında kurulur.

-- Şifre değişince artar; access token'daki `sv` ile eşleşmeyen oturum düşer.
alter table public.users
    add column session_version integer not null default 0;

-- Ayrılmış bir bağlantının geri açılması karşı tarafın onayına bağlıdır.
create table public.couple_restore_requests (
    id uuid primary key default gen_random_uuid(),
    couple_id uuid not null references public.couples(id) on delete cascade,
    requester_profile_id uuid not null references public.profiles(id) on delete cascade,
    responder_profile_id uuid not null references public.profiles(id) on delete cascade,
    status text not null default 'pending'
        check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    responded_at timestamptz,
    check (requester_profile_id <> responder_profile_id)
);

create unique index idx_couple_restore_requests_one_pending
    on public.couple_restore_requests (couple_id)
    where status = 'pending';

create index idx_couple_restore_requests_couple
    on public.couple_restore_requests (couple_id, created_at desc);

-- Kişi başına depolama kotası. Anahtar, dosya adının başındaki UUID'dir: ayrılıkta
-- klasör `archived-` önekini alır ama dosya adı aynı kalır.
create table public.storage_uploads (
    object_id uuid primary key,
    profile_id uuid not null references public.profiles(id) on delete cascade,
    bytes bigint not null check (bytes >= 0),
    created_at timestamptz not null default now(),
    completed_at timestamptz
);

create index idx_storage_uploads_profile on public.storage_uploads (profile_id);
