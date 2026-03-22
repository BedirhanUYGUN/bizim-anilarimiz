# Architecture Notes

## Backend

FastAPI katmani, mobil istemci ile Supabase arasinda bir BFF gibi davranir. Bu teslimatta ana veri katmani `SupabaseStore` ile gercek `Auth`, `PostgREST` ve `Storage` endpointlerine baglanir. `InMemoryStore` yalnizca development fallback ve test amaciyla korunur.

Gercek ortama geciste asagidaki sira izlenmelidir:

1. Supabase migration'larini uygula.
2. Backend'e `SUPABASE_URL`, `SUPABASE_ANON_KEY` ve `SUPABASE_SERVICE_ROLE_KEY` ver.
3. Mobil istemciye `EXPO_PUBLIC_SUPABASE_URL` ve `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` ver.
4. Mobil istemciden gercek access token gonder.
5. `AUTH_DEV_FALLBACK_ENABLED=false` yaparak demo fallback'i kapat.
6. Upload ve push katmanini production provider ile sertlestir.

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

1. onboard/auth
2. pair invite olusturma veya redeem
3. tab navigation: feed, map, bucket, dashboard

Bu repo, native widget kodunu dahil etmez. Widget veri kontratlari backend ve dashboard modelinde hazirlandi.

---

## Ekran — Endpoint Eslesmesi

| Ekran | Dosya | Kullandigi Endpoint'ler |
|-------|-------|------------------------|
| Auth (OTP) | `mobile/app/auth.tsx` | Supabase Auth (dogrudan), `POST /auth/session/supabase` |
| Index (gate) | `mobile/app/index.tsx` | — (yonlendirme) |
| Pairing | `mobile/app/pairing.tsx` | `GET /couple`, `POST /pair-invites`, `POST /pair-invites/redeem` |
| Ani Olusturma | `mobile/app/create-memory.tsx` | `POST /memories` |
| Feed | `mobile/app/(tabs)/feed.tsx` | `GET /memories` |
| Map | `mobile/app/(tabs)/map.tsx` | `GET /memories/map` (henuz baglanmadi) |
| Bucket List | `mobile/app/(tabs)/bucket.tsx` | `GET /bucket-list` |
| Dashboard | `mobile/app/(tabs)/dashboard.tsx` | `GET /dashboard`, `GET /daily-question/today` |

### Henuz mobil ekrani olmayan endpoint'ler

- `POST /uploads/presign` — medya upload UI yok
- `PATCH /me` — profil duzenleme ekrani yok
- `POST /devices` — otomatik device token kaydi yok
- `PATCH /couple` — cift bilgisi duzenleme yok
- `POST /memories/{id}/comments` — yorum ekleme UI yok
- `POST /daily-question/{id}/answer` — cevap girisi yok
- `GET /daily-question/{id}/results` — reveal ekrani yok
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
Kullanici email girer
  → Supabase Auth: signInWithOtp(email)
  → Supabase email OTP gonderir
  → Kullanici 6 haneli kodu girer
  → Supabase Auth: verifyOtp(email, token)
  → Supabase Session dondurlur (access_token)
  → Mobile: api.setAccessToken(token)
  → Mobile: POST /auth/session/supabase { access_token }
  → Backend: Supabase Auth /user ile token dogrulanir
  → Backend: profiles tablosunda upsert
  → Mobile: Pairing ekranina yonlendirilir
```

### Cift Eslesme Akisi

```
Alice:
  POST /pair-invites → 6 haneli kod uretilir (48 saat TTL)
  → Kodu Bob'a gonderir

Bob:
  POST /pair-invites/redeem { code }
  → Kod dogrulanir (suresi, kullanilmis mi, kendi kodu mu)
  → couples tablosuna yeni kayit (status: active)
  → couple_members tablosuna Alice + Bob eklenir
  → pair_invites tablosunda accepted_by guncellenir
  → Couple nesnesi dondurulur
```

### Ani Olusturma Akisi (Faz 2 hedefi)

```
Kullanici medya secer (henuz yok)
  → POST /uploads/presign { file_name, content_type, folder }
  → Backend: Supabase Storage signed URL olusturur
  → Mobile: Dosyayi signed URL'e PUT ile yukler
  → Mobile: POST /memories { text, happened_at, lat, lon, media: [{ storage_path, media_type }] }
  → Backend: memories tablosuna kayit + memory_media tablosuna medya kayitlari
  → Feed'de gosterilir
```

### Gunun Sorusu Akisi

```
pg_cron (her gun 00:05):
  → assign_daily_questions() → her aktif cifte rastgele soru atar

Kullanici dashboard acar:
  → GET /daily-question/today
  → Backend: bugunku instance + soru metni + cevap durumu dondurur

Kullanici cevaplar (henuz UI yok):
  → POST /daily-question/{instance_id}/answer { answer }
  → Backend: daily_question_answers tablosuna kayit

Iki kisi de cevaplayinca:
  → GET /daily-question/{instance_id}/results
  → reveal: true, her iki cevap acik dondurulur
```

### Push Notification Akisi (Planlanmis)

```
Tetikleyici olay olusur (nostalji, nudge, gunun sorusu)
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
