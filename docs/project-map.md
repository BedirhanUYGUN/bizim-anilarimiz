# Proje Haritasi

## Sistemin Amaci

Ciftlere ozel ani paylasim ve etkilesim uygulamasi. Kullanicilar eslesmeden once solo anilar hazirlayabilir, partnerini davet ettikten sonra anilar ortak zaman tuneline tasinir; bucket list tutar, zaman kapsulu olusturur ve ozel gunleri takip eder.

## Katmanlar ve Sorumluluklari

```
Mobile (Expo React Native)
  ↓ HTTP (Bearer token)
Backend (FastAPI BFF)
  ↓ httpx (service_role_key)
Supabase (PostgreSQL + Auth + Storage)
```

| Katman | Sorumluluk | Ana Dizin |
|--------|-----------|-----------|
| Mobile | UI ekranlari, kullanici etkilesimi, Supabase Auth (dogrudan) | `mobile/` |
| Backend | Is mantigi, veri erisimi, auth dogrulama, BFF koprusu | `backend/` |
| Supabase | Veri saklama, RLS izolasyonu, pg_cron isler, dosya depolama | `supabase/` |

## Ana Veri Akislari

1. **Auth**: Mobile → Supabase Auth (email + sifre, email dogrulama) → Mobile → Backend (`POST /auth/session/supabase`) → Supabase profiles upsert
2. **Memory CRUD**: Mobile → Backend → Supabase (solo: owner_profile_id, paired: couple_id)
3. **Pairing**: Mobile → Backend → Supabase (pair_invites + couples + couple_members; creator solo memories are attached to the couple)
4. **Bucket List**: Mobile → Backend → Supabase (bucket_list_items)
5. **Dashboard**: Mobile → Backend (aggregated response: stats, countdown, recent)

Detayli akis diyagramlari icin: `docs/architecture.md` > Kritik Veri Akislari

## Domain — Dosya Sahipligi

| Domain | Backend | Mobile | Supabase |
|--------|---------|--------|----------|
| Auth | `routes/auth.py`, `core/security.py` | `auth.tsx`, `AuthContext.tsx` | `profiles` tablosu |
| Couple | `routes/couple.py`, `schemas/couple.py` | `pairing.tsx` | `couples`, `couple_members`, `pair_invites` |
| Memories | `routes/memories.py`, `schemas/memory.py` | `create-memory.tsx`, `feed.tsx`, `map.tsx` | `memories`, `memory_media` |
| Engagement | `routes/engagement.py`, `schemas/engagement.py` | `dashboard.tsx`, `bucket.tsx` | `bucket_list_items`, `special_dates`, `future_capsules`, `notifications_log` |
| Profile | `routes/profile.py`, `schemas/profile.py` | — (ekran yok) | `profiles`, `device_tokens` |

## Paylasilan Dosyalar (Dikkat)

Bu dosyalar birden fazla domain veya ekran tarafindan kullanilir. Degisiklik yapmadan once tum bagimliliklari kontrol et.

| Dosya | Kullanan |
|-------|----------|
| `backend/app/schemas/common.py` | Tum schema dosyalari (Literal type'lar, APIModel) |
| `backend/app/services/store.py` | Tum route handler'lar (StoreProtocol + InMemoryStore) |
| `backend/app/services/supabase_store.py` | Tum route handler'lar (production store) |
| `backend/app/api/deps.py` | Tum route handler'lar (DI) |
| `mobile/src/api/client.ts` | Tum ekranlar |
| `mobile/src/types/api.ts` | Tum ekranlar |
| `mobile/src/context/AuthContext.tsx` | Tum authenticated ekranlar |
| `mobile/src/constants/theme.ts` | Tum ekranlar |
| `mobile/src/components/SectionCard.tsx` | dashboard, bucket, muhtemelen gelecek ekranlar |
| `mobile/src/components/MemoryCard.tsx` | feed, muhtemelen gelecek ekranlar |

## Nereye Bakmaliyim?

| Soru | Bakilacak Yer |
|------|--------------|
| Bir endpoint nasil calisiyor? | `backend/app/api/routes/` altindaki ilgili dosya |
| Bir ekran hangi endpoint'leri kullaniyor? | `docs/architecture.md` > Ekran — Endpoint Eslesmesi |
| Hangi endpoint'lerin mobil UI'i yok? | `docs/api-surface.md` > Mobile Ekran kolonu |
| Gelecek fazlarda ne yapilacak? | `docs/future-phases.md` |
| Veritabani sema ve RLS detayi? | `supabase/migrations/01_core_schema.sql` |
| Mimari karar neden oyle alinmis? | `docs/adr/` |
| Bir degisiklik neleri etkiler? | `docs/change-impact-checklist.md` |
