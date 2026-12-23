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
| `GET /auth/session` | **Working** | Yalnız oturum bilgisi; anahtar (token) üretmez |
| `POST /auth/change-password` | **Working** | `profile.tsx`; yanlış mevcut şifre `400`, geçersiz oturum `401` |
| `POST /auth/resend-verification` | **Working** | Oturum gerekir, 3/saat; adres doğrulanmışsa e-posta gitmez |
| `GET /me` | **Working** | `profile.tsx` |
| `PATCH /me` | **Working** | `profile.tsx` (duzenleme modu) |
| `POST /devices` | **Working** | `_layout.tsx` (otomatik token kaydi, F3.4) |

Access token `sv` (oturum sürümü) taşır ve her istekte kullanıcı kaydıyla
karşılaştırılır. Şifre değişikliği, sıfırlama, hesap sahiplenme ve çalıntı
yenileme anahtarı sürümü artırır; bütün cihazların access token'ı hemen `401`
alır. `sv` taşımayan eski token sürüm 0 sayılır. Doğrulama hatası (`422`)
yalnız `loc`, `msg`, `type` döndürür; istemcinin yazdığı değer yanıta ve loga
girmez.

## Pairing

| Endpoint | Durum | Mobile Ekran |
|----------|-------|-------------|
| `POST /pair-invites` | **Working** | `pairing.tsx` |
| `POST /pair-invites/redeem` | **Working** | `pairing.tsx` |
| `POST /pair-invites/recover` | **Working** | `pairing.tsx`; doğrulanmış e-posta ister (`403`), 5/dakika |
| `GET /couple` | **Working** | `pairing.tsx`, `profile.tsx` |
| `PATCH /couple` | **Working** | `profile.tsx` (iliski bilgileri duzenleme) |
| `GET /couple/restorable` | **Working** | `pairing.tsx`; `requires_consent` ve `request` alanları |
| `POST /couple/restore-requests` | **Working** | `pairing.tsx`; istek açar (`201`), 5/saat, kişi başına 7 günde bir |
| `POST /couple/restore-requests/accept`, `/decline` | **Working** | `pairing.tsx`; yalnız alıcı; gövde `{ "archived_couple_id": uuid }` zorunlu |
| `DELETE /couple/restore-requests` | **Working** | `pairing.tsx`; yalnız gönderen |
| `POST /couple/restore` | **Working** | Eski APK ucu. En son ayrılınan çiftte karşı tarafın hesabı yoksa ya da ondan bekleyen istek varsa açar; aksi halde `409`. Daha eski bir partnerin isteği burada kabul edilmez |

### Bağlantıyı geri açma

Karşı tarafın hesabı duruyorsa bağlantı yalnız onun kabulüyle açılır. İstek 14
gün geçerlidir; ret, gönderen için 30 gün bekleme başlatır; geri çekilen dahil
her istekten sonra yenisi 7 gün bekler (`429`). Bekleyen istek varken ya da
taraflardan biri başkasıyla eşleşmişken `409` döner. Kabul ve ret, ekranda
görülen isteğin `archived_couple_id` değerini taşır; o çifte ait gelen bekleyen
istek yoksa `409` döner ve istemci durumu yeniler. Geri çekilecek istek yoksa
`404`. İstek açılınca alıcıya e-posta gider; gönderenin adı konuda geçmez,
gövdede en çok 40 karakterdir; gönderim hatası isteği etkilemez. Geri açılışta
hiçbir kişisel anı ortak alana taşınmaz.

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
korunur: aktif çiftin anıları, kullanıcının kendi solo anıları ve ayrıldığı
bağlantılarda kendi eklediği anılar. Sonuncular `archived: true` döner, yalnız
kullanıcının kendi yorumlarını taşır ve salt okunurdur (yazma `409`); yazarı
silebilir. Detay, harita ve dışa aktarma aynı kapsamı kullanır. Hedef kanıtı
olan anı aktif çiftte silinemez (`409`); eski bağlantıda anıyla birlikte kanıt
kaydı da silinir ve hedef "planned" durumuna döner.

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
avatar için public cache ve `nosniff` korunur. İçerik türü yalnız izin
listesindeki uzantılardan gelir; diğerleri `application/octet-stream` ve
`attachment` olarak iner. Her yanıtta `Content-Security-Policy: default-src
'none'; sandbox` vardır.
Range davranışı ve parser güvenlik düzeltmeleri için doğrudan
`starlette>=1.5.1,<2.0.0` bağımlılık sınırı tanımlıdır; geniş FastAPI alt
sınırı daha eski bir Range uygulamasına sessizce çözülmemelidir.

### Yükleme ve dışa aktarma sınırları

`POST /uploads/presign` (300/saat) eksik ya da içerik türüyle uyuşmayan
uzantıyı türün uzantısıyla değiştirir (`a.html` + `image/jpeg` → `a.jpg`); kesin
ad yanıttaki `storage_path` içindedir. Bilet izinli bayt sayısını ve türü de
imzalar. `PUT /storage/...` gövdeyi parça parça yazar: sınır aşımı `413`; boş,
tanınmayan ya da fotoğraf/video sınıfı farklı içerik `400`. Kişi başına kota
(`STORAGE_QUOTA_MB_PER_USER`) aşımı `413`, disk koruması
(`STORAGE_MIN_FREE_MB`) `507` döner; boş alan her parçadan önce yeniden
denetlenir. Aynı biletle gelen yeni istek süren yüklemeyi devralır; devralınan
istek ilk gelen parçada `409` ile durur, dosyaya ve kotaya yazmaz. Kullanıcının beşinci eşzamanlı
dosyası `429` alır; 60 saniye veri gelmeyen yükleme düşürülür. Kota yalnız
`0005` sonrasında yüklenen dosyaları sayar; tamamlanmayan ayırma 15 dakika sonra düşer. Profil fotoğrafı
değişince ve hesap silinince yalnız kota kaydı o kullanıcıya ait olan fotoğraf
silinir; kaydı olmayan dosyaya dokunulmaz.
`GET /memories/export` (5/saat) toplamı dosyaları okumadan hesaplar, 500 MB
üstünü `413` ile reddeder.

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
| `POST /future-capsules/{capsule_id}/unlock` | **Working** | `capsules.tsx` (kilit acma) |
| `POST /nudges/think-of-you` | **Working** | `dashboard.tsx` (nudge butonu) |

## Kapsam

Tablolar bütün route envanteri değildir. Güncel endpoint'ler için
`backend/app/api/routes/` kaynakları, alanlar için Pydantic schema'ları
otoritedir; mobil bağlantı ve gerçek cihaz teslimatı ayrı test edilir.

Observability endpoint'i:
- `POST /client-errors` — mobile/web client hata raporlarini kabul eder, `X-Request-ID` ile backend loglarina baglar.
