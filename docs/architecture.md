# Architecture Notes

## Backend

FastAPI katmani, mobil istemci ile Supabase arasinda bir BFF gibi davranir. Bu teslimatta ana veri katmani `SupabaseStore` ile gercek `Auth`, `PostgREST` ve `Storage` endpointlerine baglanir. `InMemoryStore` yalnizca development fallback ve test amaciyla korunur.

Observability katmani request basina `X-Request-ID` uretir veya istemciden gelen degeri tasir. Bu id response header'ina geri yazilir, backend log extra alanlarina eklenir ve mobile API hatalarinda `ApiError.requestId` olarak saklanir. Store implementasyonlarindaki public method'lar `trace_public_methods` ile sarilir; HTTPException ve beklenmeyen exception'lar merkezi olarak operation/duration/request_id bilgisiyle loglanir.

Mobile ve web client hatalari backend'deki `POST /client-errors` endpoint'ine raporlanabilir. Mobile tarafinda `captureException` global JS handler, React Query cache handler'lari ve API request wrapper'i tarafindan kullanilir.

Gercek ortama geciste asagidaki sira izlenmelidir:

1. Supabase migration'larini uygula.
2. Backend'e `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` ve `SUPABASE_SECRET_KEY` ver (legacy `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` isimleri de desteklenir; yeni isimler doluysa onlar kazanir). `SUPABASE_JWT_SECRET` sadece legacy HS256 imzali projeler icin gereklidir — yeni projelerde token dogrulamasi JWKS (ES256) ile yapilir.
3. Mobil istemciye `EXPO_PUBLIC_SUPABASE_URL` ve `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` ver.
4. Mobil istemciden gercek access token gonder.
5. `AUTH_DEV_FALLBACK_ENABLED=false` yaparak demo fallback'i kapat.
6. Upload ve push katmanini production provider ile sertlestir.

### Timezone & Date Comparisons

Tüm `target_date`, `event_date`, `happened_at`, `open_at` karşılaştırmaları **UTC esaslı** yapılır. Mobile cihazın local timezone'u UI display için kullanılır ama backend kararları (geçmiş/gelecek kontrolü, dashboard countdown, anniversary recurrence) UTC tabanlıdır. Türkiye'de (UTC+3) gece-yarısı geçişinde ±1 günlük drift olasıdır. İleride couple başına timezone alanı eklenirse buradan migrate edilebilir.

## Supabase

SQL migration iki hedefe gore yazildi:

- cift bazli veri izolasyonu
- ileride yeni ozellik eklerken tablo kirmadan ilerleme

Storage bucket mantigi:

- `memories/{couple_id}/{filename}`
- `avatars/{profile_id}/{filename}`
- `capsules/{couple_id}/{filename}`
- `bucket-proofs/{couple_id}/{filename}`

## Mobile

Mobil istemci Expo Router ile sekillendirildi. Ilk ekran akisi:

1. auth: email + sifre ile kayit/giris
2. email dogrulama: HTTPS web callback (`/auth-confirm`)
3. tab navigation: feed, map, bucket, dashboard
4. kullanici isterse daha sonra partner daveti olusturma veya redeem

Bu repo, native widget kodunu dahil etmez. Widget veri kontratlari backend ve dashboard modelinde hazirlandi.

---

## Ekran — Endpoint Eslesmesi

| Ekran | Dosya | Kullandigi Endpoint'ler |
|-------|-------|------------------------|
| Auth (email + sifre) | `mobile/app/auth.tsx` | Supabase Auth (dogrudan), `POST /auth/session/supabase` |
| Index (gate) | `mobile/app/index.tsx` | — (yonlendirme) |
| Pairing | `mobile/app/pairing.tsx` | `GET /couple`, `POST /pair-invites`, `POST /pair-invites/redeem` |
| Ani Olusturma | `mobile/app/create-memory.tsx` | `POST /memories` |
| Feed | `mobile/app/(tabs)/feed.tsx` | `GET /memories` |
| Map | `mobile/app/(tabs)/map.tsx` | `GET /memories/map` (henuz baglanmadi) |
| Bucket List | `mobile/app/(tabs)/bucket.tsx` | `GET /bucket-list` |
| Dashboard | `mobile/app/(tabs)/dashboard.tsx` | `GET /dashboard` |

### Henuz mobil ekrani olmayan endpoint'ler

- `POST /uploads/presign` — medya upload UI yok
- `PATCH /me` — profil duzenleme ekrani yok
- `POST /devices` — otomatik device token kaydi yok
- `PATCH /couple` — cift bilgisi duzenleme yok
- `POST /memories/{id}/comments` — yorum ekleme UI yok
- `POST /bucket-list` — olusturma formu yok
- `PATCH /bucket-list/{id}` — duzenleme yok
- `POST /bucket-list/{id}/complete` — tamamlama yok
- `POST /special-dates` — ozel gun ekleme yok
- `GET /special-dates` — liste ekrani yok
- `POST /future-capsules` — kapsul olusturma yok
- `GET /future-capsules` — kapsul listesi yok
- `GET /future-capsules/{id}/unlock` — kapsul acma yok
- `POST /nudges/think-of-you` — nudge butonu yok

---

## Kritik Veri Akislari

### Auth Akisi

```
Kullanici email + sifre ile kayit olur
  → Supabase Auth: signUp({ email, password, emailRedirectTo: /auth-confirm })
  → Supabase dogrulama email'i gonderir
  → Kullanici HTTPS dogrulama linkine tiklar
  → Web /auth-confirm callback'i Supabase session'i dogrular ve kullaniciyi tekrar girise yonlendirir
  → Kullanici email + sifre ile giris yapar
  → Supabase Auth: signInWithPassword(email, password)
  → Supabase Session dondurulur (access_token)
  → Mobile: api.setAccessToken(token)
  → Mobile: POST /auth/session/supabase { access_token }
  → Backend: token yerel olarak dogrulanir
     - ES256 (yeni projeler): {SUPABASE_URL}/auth/v1/.well-known/jwks.json uzerinden
       public key cekilir (cache'li), imza + aud + iss + exp kontrol edilir
     - HS256 (legacy projeler): SUPABASE_JWT_SECRET ile ayni kontroller
  → Backend: profiles tablosunda upsert
  → Mobile: Pairing ekranina yonlendirilir
```

### Sifre Sifirlama Akisi

```
Kullanici "Sifremi unuttum" ekraninda email girer
  → Supabase Auth: resetPasswordForEmail(email, redirectTo: /reset-password)
  → Supabase sifre sifirlama email'i gonderir
  → Kullanici HTTPS linkine tiklar
  → Web /reset-password callback'i token'i dogrular
  → Kullanici yeni sifreyi web formunda belirler
  → Web session'i kapatir ve uygulamayi acma linki gosterir
  → Kullanici uygulamada yeni sifresiyle giris yapar
```

### Cift Eslesme Akisi

```
Alice:
  Uygulamaya girer ve isterse once solo anilar hazirlar
  POST /pair-invites → 6 haneli kod uretilir (48 saat TTL)
  → Kodu Bob'a gonderir

Bob:
  POST /pair-invites/redeem { code }
  → Kod dogrulanir (suresi, kullanilmis mi, kendi kodu mu)
  → couples tablosuna yeni kayit (status: active)
  → couple_members tablosuna Alice + Bob eklenir
  → Alice'in solo anilari yeni couple_id'ye baglanir
  → pair_invites tablosunda accepted_by guncellenir
  → Couple nesnesi dondurulur
```

### Ani Olusturma Akisi (Faz 2 hedefi)

```
Kullanici medya secer (henuz yok)
  → POST /uploads/presign { file_name, content_type, folder }
  → Backend: Supabase Storage signed URL olusturur
     - solo kullanicida path: memories/{user_id}/...
     - eslesmis kullanicida path: memories/{couple_id}/...
  → Mobile: Dosyayi signed URL'e PUT ile yukler
  → Mobile: POST /memories { text, happened_at, lat, lon, media: [{ storage_path, media_type }] }
  → Backend: memories tablosuna kayit + memory_media tablosuna medya kayitlari
     - eslesme yoksa couple_id null, owner_profile_id kullanici
     - eslesme varsa couple_id aktif cift
  → Feed'de gosterilir
```

### Push Notification Akisi (Planlanmis)

```
Tetikleyici olay olusur (nostalji, nudge, kapsul)
  → notifications_log tablosuna kayit yazilir
  → Push service: device_tokens tablosindan alicinin token'i cekilir
  → Push provider'a (FCM/Expo Push) gonderilir
  → delivered_at guncellenir
```

---

## Store Protocol Zinciri

Yeni bir veri operasyonu eklendiginde su zincir TAMAMI guncellenmelidir:

```
StoreProtocol (method signature)
  → InMemoryStore (implementation)
  → SupabaseStore (implementation)
  → Pydantic schema (request/response)
  → Route handler
  → mobile/src/types/api.ts
  → mobile/src/api/client.ts
  → Ilgili mobile ekran
```

Bu zincirde bir halka atlanirsa tutarsizlik olusur.
