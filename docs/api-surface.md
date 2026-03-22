# API Surface

## Auth and profile

| Endpoint | Durum | Mobile Ekran |
|----------|-------|-------------|
| `POST /auth/session/supabase` | **Working** | `auth.tsx` (AuthContext uzerinden) |
| `GET /me` | **Working** | `profile.tsx` |
| `PATCH /me` | **Working** | `profile.tsx` (duzenleme modu) |
| `POST /devices` | **Working** | `_layout.tsx` (otomatik token kaydi, F3.4) |

## Pairing

| Endpoint | Durum | Mobile Ekran |
|----------|-------|-------------|
| `POST /pair-invites` | **Working** | `pairing.tsx` |
| `POST /pair-invites/redeem` | **Working** | `pairing.tsx` |
| `GET /couple` | **Working** | `pairing.tsx`, `profile.tsx` |
| `PATCH /couple` | **Working** | `profile.tsx` (iliski bilgileri duzenleme) |

## Memories

| Endpoint | Durum | Mobile Ekran |
|----------|-------|-------------|
| `POST /memories` | **Working** | `create-memory.tsx` (metin + medya + konum) |
| `GET /memories` | **Working** | `feed.tsx` |
| `GET /memories/{memory_id}` | **Working** | `memory-detail.tsx` |
| `POST /memories/{memory_id}/comments` | **Working** | `memory-detail.tsx` (yorum formu) |
| `GET /memories/map` | **Working** | `map.tsx` (react-native-maps entegrasyonu) |
| `POST /uploads/presign` | **Working** | `create-memory.tsx` (F2.4 validasyon dahil) |

## Engagement

| Endpoint | Durum | Mobile Ekran |
|----------|-------|-------------|
| `GET /daily-question/today` | **Working** | `dashboard.tsx` |
| `POST /daily-question/{instance_id}/answer` | **Working** | `dashboard.tsx` (cevap formu) |
| `GET /daily-question/{instance_id}/results` | **Working** | `dashboard.tsx` (reveal karti) |
| `GET /bucket-list` | **Working** | `bucket.tsx` |
| `POST /bucket-list` | **Working** | `bucket.tsx` (FAB + overlay form) |
| `PATCH /bucket-list/{item_id}` | **Working** | `bucket.tsx` (duzenleme overlay) |
| `POST /bucket-list/{item_id}/complete` | **Working** | `bucket.tsx` (F3.3 kanit secimi) |
| `GET /dashboard` | **Working** | `dashboard.tsx` |
| `GET /special-dates` | **Working** | `special-dates.tsx`, `dashboard.tsx` |
| `POST /special-dates` | **Working** | `special-dates.tsx` (ekleme formu) |
| `POST /future-capsules` | **Working** | `capsules.tsx` |
| `GET /future-capsules` | **Working** | `capsules.tsx` |
| `GET /future-capsules/{capsule_id}/unlock` | **Working** | `capsules.tsx` (kilit acma) |
| `POST /nudges/think-of-you` | **Working** | `dashboard.tsx` (nudge butonu) |

## Ozet

- **Toplam endpoint:** 28
- **Backend'de calisan:** 28/28 (tumu)
- **Mobile'da bagli:** 28/28 (100%)

Tum backend endpoint'leri implement edilmis ve calisir durumda. Tum 28 endpoint mobile'da bagli. F3.4 ile push notification ve device token kaydi eklendi.
