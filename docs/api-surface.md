# API Surface

Bu belge kısmi endpoint/ekran eşleştirmesidir; toplam endpoint veya mobil
bağlantı kapsamı sayımı değildir. Üretim mimarisi kendi JWT oturumumuz ve
PostgreSQL'dir. Aşağıdaki anı arama/sayfalama sözleşmesi 25 Ekim 2026 kaynak
değişikliğiyle güncellenmiştir; diğer bölümlerin tarihsel ekran notları tam
ürün kapsamı kanıtı sayılmamalıdır.

## Auth and profile

| Endpoint | Durum | Mobile Ekran |
|----------|-------|-------------|
| `POST /auth/register`, `POST /auth/login` | **Working** | `(auth)/auth.tsx` (AuthContext üzerinden) |
| `POST /auth/refresh`, `POST /auth/logout` | **Working** | AuthContext / oturum yaşam döngüsü |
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

### Anı listesinde arama, medya filtresi ve SQL sayfalama

`GET /memories` geriye uyumlu `MemoryResponse[]` döndürür; yeni envelope,
toplam sayı veya cursor eklenmez. Bearer oturumu ve store yetki kapsamı
korunur: yalnız aktif çiftin anıları ile kullanıcının kendi solo anıları.

| Query alanı | Sözleşme |
|-------------|----------|
| `limit` | Varsayılan `20`; HTTP'de `1..100` |
| `offset` | Varsayılan `0`; en az `0` |
| `q` | İsteğe bağlı, en fazla 200 karakter; baş/son boşluk atılır, boşsa filtre yoktur |
| `media_type` | İsteğe bağlı `photo`, `video` veya `note`; tümü için alan gönderilmez |

Arama anı metninde literal alt metin aramasıdır. `%`, `_`, ters bölü ve SQL
gibi görünen metinler joker/komut değildir. Türkçe `I→ı`, `İ→i` eşlemesi
ardından küçük harfe dönüşüm her iki store'da aynıdır; noktalı ve noktasız
harf ayrımı korunur. Fotoğraf/video filtresi en az bir eşleşen medya ister;
karma medyalı anı yinelenmez. Not filtresi medyasız ve boş olmayan metinli
anıyı seçer.

Filtreler SQL `LIMIT/OFFSET` öncesi uygulanır. Sıra `happened_at DESC, id DESC`
olduğundan eş tarihli kayıtların sırası da bellidir. Eşzamanlı yeni kayıtlar
offset sayfalamanın doğası gereği sayfa sınırını kaydırabilir; cursor
sözleşmesi bu değişiklikte eklenmemiştir. İç export çağrısının `100000`
sınırı korunur; HTTP'nin 100'lük üst sınırı export'a uygulanmaz.
`GET /memories/map` ayrı ve mevcut 500 kayıt sınırını korur.

Store imzası:
`list_memories(user_id, limit, offset, *, q=None, media_type=None)`.
Mobil istemcinin mevcut `listMemoriesPaged(limit, offset)` çağrısı geçerlidir;
opsiyonel üçüncü filtre argümanı eklenir. Arama/filtre sorgu anahtarları
mevcut anı prefix'i altında kalmalı; sayfalar filtre değişince sıfırlanmalı ve
hesap/çift önbellek epoch sınırı korunmalıdır.

Yeni `0004_memory_search_paging.sql` yalnız additive indeksler ve PostgreSQL'in
`pg_trgm` uzantısını ekler. Uzantı kurulumu veritabanında `CREATE` yetkisi
gerektirir; mevcut satırlarda veri göçü yoktur. `0001`–`0003` değiştirilmez.
Yeni mobil arama davranışı için önce bu sözleşmeyi destekleyen API gerekir;
eski API bilinmeyen filtre query alanlarını yok sayabilir.

### İmzalı medya indirmelerinde video aralığı

`GET /storage/{bucket}/{object_path}` mevcut GET bileti, yol güvenliği ve
public avatar davranışını korur. Dosya tümüyle bytes'a yüklenmek yerine
`FileResponse` ile gönderilir; geçerli byte aralığı `206`, karşılanamayan
aralık `416`, bozuk Range `400` döndürür. Özel dosyada kısa özel cache,
avatar için public cache ve `nosniff` korunur. Bu indirme değişikliği,
`PUT` yükleme gövdesinin streaming işlendiği anlamına gelmez.
Range davranışı ve parser güvenlik düzeltmeleri için doğrudan
`starlette>=1.5.1,<2.0.0` bağımlılık sınırı tanımlıdır; geniş FastAPI alt
sınırı daha eski bir Range uygulamasına sessizce çözülmemelidir.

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

## Kapsam

Tablolar bütün route envanteri değildir. Güncel endpoint'ler için
`backend/app/api/routes/` kaynakları, alanlar için Pydantic schema'ları
otoritedir; mobil bağlantı ve gerçek cihaz teslimatı ayrı test edilir.

Observability endpoint'i:
- `POST /client-errors` — mobile/web client hata raporlarini kabul eder, `X-Request-ID` ile backend loglarina baglar.
