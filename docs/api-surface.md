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
| `POST /memories/{memory_id}/media` | **Working** | `create-memory.tsx`, `memory-detail.tsx` (eksik/yeni medya) |
| `GET /memories/map` | **Working** | `map.tsx` (react-native-maps entegrasyonu) |
| `POST /uploads/presign` | **Working** | `create-memory.tsx` (F2.4 validasyon dahil) |

### Güvenli anı yazma tekrarları

`POST /memories` ve `POST /memories/{memory_id}/media`, isteğe bağlı
`client_operation_id` (UUID v4) alanını kabul eder. Aynı kullanıcı, işlem
kimliği, kapsam ve içerikle tekrar edilen istek aynı anıyı döndürür; anı,
medya veya bildirim tekrar oluşturulmaz. İlk isteğin yanıtı kaybolursa istemci
aynı kimliği ve aynı payload'ı saklayarak yeniden göndermelidir. Farklı içerik,
hedef anı veya eşleşme kapsamıyla aynı kimliği kullanmak `409` döndürür.
Silinmiş bir anının işlemini tekrarlamak anıyı yeniden oluşturmaz (`404`).
Kimliği göndermeyen eski istemciler mevcut davranışla çalışmaya devam eder.

Anı oluşturulduktan sonraki eksik dosyalar yeni bir anı oluşturmadan
`POST /memories/{memory_id}/media` ile eklenir. Her yeni append batch'inin
ayrı işlem kimliği vardır; aynı batch'in ağ tekrarları bu kimliği korur.
İşlem kayıtları ve anı/medya/bildirim değişiklikleri tek veritabanı
transaction'ında yazılır. Migration: `0003_memory_write_operations.sql`.

Yayın sırası: önce `0003` migration'ı ve güncel API dağıtılır, ardından mobil
build yayımlanır. Eski API `client_operation_id` alanını yok sayabileceği için
yalnızca mobil yayını, yanıtı kaybolan yazmalar için güvenli tekrar garantisi
sağlamaz. Eklenen şema mevcut istemcilerle geriye uyumludur.

## Engagement

| Endpoint | Durum | Mobile Ekran |
|----------|-------|-------------|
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

- **Toplam endpoint:** 25
- **Backend'de calisan:** 25/25 (tumu)
- **Mobile'da bagli:** 25/25 (100%)

Tum backend endpoint'leri implement edilmis ve calisir durumda. Tum 25 endpoint mobile'da bagli. F3.4 ile push notification ve device token kaydi eklendi.

Observability endpoint'i:
- `POST /client-errors` — mobile/web client hata raporlarini kabul eder, `X-Request-ID` ile backend loglarina baglar.
