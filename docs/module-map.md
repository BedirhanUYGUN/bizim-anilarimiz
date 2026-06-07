# Modul Haritasi

Her ana modul icin sorumluluk, sahip oldugu dosyalar, dis bagimliliklari ve dikkat edilmesi gereken impact alanlari.

---

## Auth Modulu

**Amac:** Email + sifre ile kullanici girisi, email dogrulama, token dogrulama, profil olusturma.

**Dosyalar:**
- `backend/app/api/routes/auth.py` — `POST /auth/session/supabase`
- `backend/app/core/security.py` — Bearer token extraction, user resolution
- `mobile/app/auth.tsx` — email + sifre giris/kayit ekrani
- `mobile/src/context/AuthContext.tsx` — Session state management
- `mobile/src/lib/supabase.ts` — Supabase client init

**Dis Bagimliliklari:**
- Supabase Auth servisi (email dogrulama, sifre sifirlama, token dogrulama)
- `profiles` tablosu (upsert)

**Impact Alanlari:**
- Token formati veya dogrulama degisirse TUM authenticated endpoint'ler etkilenir
- AuthContext degisirse TUM mobile ekranlar etkilenir
- `AUTH_DEV_FALLBACK_ENABLED` kapanirsa dev workflow degisir

---

## Couple (Cift Eslesme) Modulu

**Amac:** Davet kodu ile cift olusturma, cift bilgisi yonetimi.

**Dosyalar:**
- `backend/app/api/routes/couple.py` — pair-invites, couple CRUD
- `backend/app/schemas/couple.py` — Pairing schemas
- `mobile/app/pairing.tsx` — Davet kodu olusturma/kullanma ekrani

**Dis Bagimliliklari:**
- `profiles` (couple member olabilmek icin profil gerekli)
- Diger tum domain'ler `couple_id` uzerinden bu modüle bagimli

**Impact Alanlari:**
- `couple_id` tum domain tablolarinda FK — couple olusturma bozulursa hicbir sey calismaz
- Pairing tamamlanmadan tab ekranlarina gecis mumkun olmamali

---

## Memories (Anilar) Modulu

**Amac:** Ani olusturma (metin + medya), listeleme, harita gorunumu, yorum.

**Dosyalar:**
- `backend/app/api/routes/memories.py` — memories CRUD, map, upload presign
- `backend/app/schemas/memory.py` — Memory schemas
- `mobile/app/create-memory.tsx` — Ani olusturma (su an sadece metin)
- `mobile/app/(tabs)/feed.tsx` — Ani feed listesi
- `mobile/app/(tabs)/map.tsx` — Harita gorunumu (placeholder)
- `mobile/src/components/MemoryCard.tsx` — Ani karti componenti

**Dis Bagimliliklari:**
- Supabase Storage (medya upload icin presign URL)
- `couple_id` (cift izolasyonu)

**Impact Alanlari:**
- `MemoryCard` feed disinda da kullanilabilir (capsule reveal, bucket completion)
- Upload presign endpoint henuz mobile'a baglanmamis — F2.1'de baglanacak
- Harita kutuphanesi henuz yok — F2.2'de eklenecek

---

## Engagement (Etkilesim) Modulu

**Amac:** Bucket list, dashboard, ozel gunler, zaman kapsulleri, nudge.

**Dosyalar:**
- `backend/app/api/routes/engagement.py` — Tum engagement endpoint'leri
- `backend/app/schemas/engagement.py` — Engagement schemas
- `mobile/app/(tabs)/dashboard.tsx` — Dashboard ekrani
- `mobile/app/(tabs)/bucket.tsx` — Bucket list ekrani
- `mobile/src/components/SectionCard.tsx` — Bolum karti componenti

**Dis Bagimliliklari:**
- `couple_id` (cift izolasyonu)
- pg_cron (`queue_nostalgia_notifications`)
- `notifications_log` tablosu (push gonderim icin — henuz aktif degil)

**Impact Alanlari:**
- En buyuk modul — 6 farkli feature tek route dosyasinda
- Dashboard bircok feature'in ozet verisini gosteriyor — feature degisiklikleri dashboard'u etkiler
- `SectionCard` birden fazla ekranda kullaniliyor
- Kapsul ve ozel gun ekranlari tamamen eksik (F4.1, F4.2)

---

## Profile Modulu

**Amac:** Kullanici profil bilgileri, device token kaydi.

**Dosyalar:**
- `backend/app/api/routes/profile.py` — `/me`, `/devices`
- `backend/app/schemas/profile.py` — Profile schemas

**Dis Bagimliliklari:**
- `profiles` tablosu
- `device_tokens` tablosu

**Impact Alanlari:**
- Mobil ekran yok — profil duzenleme ve device kaydi F3.4 ve F4 ile gelecek
- Device token kaydi push notification (F3.4) icin on kosul

---

## Supabase / Data Modulu

**Amac:** Veritabani semasi, RLS politikalari, pg_cron isler.

**Dosyalar:**
- `supabase/migrations/01_core_schema.sql` — Tum tablolar, RLS, indexler, seed
- `supabase/migrations/02_scheduled_jobs.sql` — pg_cron fonksiyonlari
- `supabase/migrations/03_storage_policies.sql` — Storage bucket ve RLS policy'leri
- `supabase/migrations/04_pair_invites_invitee_email.sql` — Davet e-posta alani
- `supabase/migrations/05_memory_delete_policies.sql` — Ani silme policy'leri
- `supabase/migrations/06_solo_memories.sql` — Eslesme oncesi solo ani destegi
- `supabase/migrations/07_drop_daily_questions.sql` — Kaldirilan gunluk soru semasini temizleme

**Dis Bagimliliklari:**
- `SupabaseStore` tum sorgulari bu semaya karsi calistirir
- RLS politikalari Supabase Auth uid'sine bagimli

**Impact Alanlari:**
- Kolon adi degisikligi `SupabaseStore` sorgularini kirar
- RLS policy degisikligi guvenligi dogrudan etkiler
- Yeni tablo eklendiginde StoreProtocol zinciri tamami guncellenmelidir

---

## Cross-Module Bagimlilik Ozeti

```
Auth ──→ Profile ──→ Couple ──→ Memories
                         │──→ Engagement (bucket, capsule, special-dates, nudge)
                         │──→ Dashboard (aggregated view)

Supabase ←── SupabaseStore ←── Route Handlers ←── Mobile Screens
                                      ↑
                              StoreProtocol (interface)
                                      ↑
                              InMemoryStore (test/dev)
```
