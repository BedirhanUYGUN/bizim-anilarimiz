-- 0002_account_claim.sql
--
-- Supabase'den tasinan hesaplarin tek seferlik sahiplenilmesi.
--
-- Tasinan kullanicilarin parola ozetleri getirilemedi (auth.users PostgREST'e
-- acik degil). Bu yuzden tasinan hesaplar "parolasi henuz belirlenmemis" olarak
-- gelir ve kullanici uygulamada bir kez yeni parola belirler.
--
-- `password_set_at` bu durumun tek kaynagidir:
--   * NULL  -> parola kullanici tarafindan hic belirlenmedi (tasinan hesap).
--   * dolu  -> kullanici parolasini belirledi; sahiplenme yolu KAPALI.
--
-- Varsayilan deger bilinçli olarak "simdi": normal kayit akisi kolonu hic
-- yazmaz ve otomatik olarak "belirlenmis" sayilir. Yalnizca goc betigi bu
-- alani acikca NULL yazar. Boylece yeni bir hesap kazara sahiplenilebilir
-- duruma dusemez.

alter table public.users
  add column if not exists password_set_at timestamptz not null default timezone('utc', now());

alter table public.users
  alter column password_set_at drop not null;

comment on column public.users.password_set_at is
  'Kullanici parolasini en son ne zaman belirledi. NULL ise hesap Supabase''den tasindi ve henuz sahiplenilmedi.';

-- Sahiplenme jetonlari da diger e-posta jetonlariyla ayni tabloda tutulur:
-- ayni omur, ayni tek kullanimlik davranis, ayni temizlik isi.
alter type public.auth_token_purpose add value if not exists 'account_claim';
