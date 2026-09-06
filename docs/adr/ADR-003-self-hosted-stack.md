# ADR-003 — Supabase'den kendi sunucumuza geçiş

**Tarih:** 2026-09-06
**Durum:** Kabul edildi, uygulandı
**Bağlam sahibi:** Bedirhan Uygun

## Karar

Uygulamanın tüm sunucu tarafı — veritabanı, kimlik doğrulama, dosya depolama ve
zamanlanmış işler — Supabase'den çıkarıldı ve kendi VPS'imizde Docker ile
çalışan bir yığına taşındı. Mobil uygulama yalnızca kendi API'mizle konuşuyor.

## Neden

Supabase dört ayrı bağımlılık getiriyordu: PostgREST üzerinden veri erişimi,
Auth, Storage ve pg_cron. Her biri kendi sözleşmesini ve arıza modunu taşıyordu;
hepsi tek bir sağlayıcıya bağlıydı. Uygulamanın kendi sunucusu zaten vardı
(Ornek Uygulama VPS'i), üzerinde ikinci bir uygulamayı taşıyacak kaynak da mevcuttu.
Kendi yığınımızda veri, kimlik ve dosyalar tek yerde, tek yedekleme ve tek
geri dönüş prosedürüyle yönetiliyor.

## Ne değişti

### Şema

Supabase'deki 22 migration gerçek bir PostgreSQL 17 üzerinde sırayla
koşturuldu; ortaya çıkan şema `pg_dump` ile alındı ve
`backend/db/migrations/0001_baseline.sql` olarak dondurudu. **Şema elle
çevrilmedi** — böylece canlıda çalışan yapıdan sapma olmadı; temiz bir
veritabanında kurulan şema, türetilen şemayla 251 nesnede (kolon, kısıt,
indeks, trigger, fonksiyon gövdesi, enum) birebir eşleşiyor.

Supabase'e özgü katmanlar çıkarıldı:

| Çıkan | Gerekçe |
|---|---|
| RLS policy'leri | Veritabanına yalnızca backend bağlanıyor. Yetki kararları uygulama katmanında (`couple_id` kapsam kontrolleri) veriliyor; policy'lerin dayandığı `auth.uid()` Supabase'e özgüydü. |
| `auth` şeması | Yerine `public.users` geldi; `profiles.id` artık ona bağlı (aynı UUID). |
| `storage` şeması | Dosyalar diskte; `cleanup_orphan_storage()` uygulama katmanına taşındı. |
| `cron`, `net`, `vault` | Zamanlama scheduler container'ına geçti. |

İş mantığı taşıyan SQL fonksiyonları (`queue_nostalgia_notifications`,
`unlock_due_future_capsules`, `cleanup_expired_pair_invites`, trigger'lar)
**olduğu gibi korundu**.

### Veri erişimi

`supabase_store.py` → `db_store.py`. Dosyanın 2.500 satırlık iş mantığı
(nudge limitleri, kapsül durum geçişleri, bucket geçişleri, aylarca biriken
S-xxx güvenlik düzeltmeleri) korundu; yalnızca altındaki taşıyıcı katman
değişti: PostgREST HTTP çağrıları yerine `app/services/db.py` üzerinden
parametreli SQL.

Filtre sözlüğü PostgREST dilinden (`"eq.{id}"`) kendi küçük sözlüğümüze
çevrildi: düz değer eşitlik, `IsNull` / `NotNull` / `NotEq` / `Gte` / `Gt` /
`Lte` / `In` diğer karşılaştırmalar.

**Taşıyıcı değişiminin iki sessiz tuzağı** yakalandı ve tek yerden çözüldü:

1. PostgREST zaman damgalarını **metin**, psycopg **`datetime`** döndürüyor.
   Okuma tarafına tip toleranslı `as_datetime` / `as_date` kondu; yazma
   tarafında `.isoformat()` çağrıları kaldırıldı.
2. psycopg `uuid` kolonlarını **`UUID` nesnesi** döndürüyor; kod ise kimlikleri
   her yerde metin olarak karşılaştırıyor. Bağlantı düzeyinde `uuid → str` ve
   `numeric → float` yükleyicileri kaydedildi, böylece önceki sözleşme korundu.

### Kimlik doğrulama

Supabase Auth yerine kendi akışımız: kayıt, giriş, token yenileme, çıkış,
şifre sıfırlama, e-posta doğrulama, şifre değiştirme.

- Parolalar **bcrypt** ile özetlenir. Supabase Auth da bcrypt kullanıyordu;
  yani özetler taşınabilir olsaydı kullanıcılar aynı şifreyle girerdi. Pratikte
  özetlere erişilemedi (aşağıdaki sahiplenme bölümü).
- **Access token**: kısa ömürlü HS256 JWT, sunucuda durum tutmaz.
- **Refresh token**: uzun ömürlü rastgele dize, veritabanında yalnızca SHA-256
  özeti saklanır, her kullanımda döndürülür (rotation).
- **Sızıntı tespiti**: yalnızca daha önce *yenisiyle değiştirilmiş* bir token
  tekrar sunulursa tüm oturumlar kapatılır. Çıkışta iptal edilen token yeniden
  sunulursa yalnızca reddedilir — geç kalmış bir istemci isteği saldırı
  sayılmaz.
- Numaralandırma koruması: giriş ve şifre sıfırlama, kayıtlı ve kayıtsız
  e-posta için aynı yanıtı verir; kullanıcı yoksa bile parola doğrulaması
  çalıştırılır (yanıt süresi bilgi sızdırmasın).

### Taşınan hesapların sahiplenilmesi

Parola özetleri Supabase'den getirilemedi: `auth.users` PostgREST'e açık değil
ve Management API token'ı geçersiz. Taşınan hesaplar bu yüzden
`password_set_at = NULL` ile gelir — "parola kullanıcı tarafından hiç
belirlenmedi" demektir.

Kullanıcı, uygulamayı zaten kurduğu cihazda tanınır: cihazın bildirim jetonu
`device_tokens` tablosunda o hesaba kayıtlıdır ve bu, kullanıcının o cihazda
oturum açmış olduğunun kanıtıdır. `/auth/claim/device` bu jetonu tanıyıp kısa
ömürlü bir sahiplenme jetonu verir, `/auth/claim/complete` yeni parolayı
kaydedip **doğrudan oturum açar** — kullanıcı ayrıca giriş yapmaz.

Yol bilinçli olarak dar tutuldu:

- Yalnızca `password_set_at is null` olan hesaplar için açılır. Sıradan bir
  hesap, cihazı tanınsa bile sahiplenilemez; aksi halde bu uç, kayıtlı cihazı
  olan herkes için parola sıfırlama yolu olurdu.
- Sahiplenme jetonu 15 dakika yaşar ve tek kullanımlıktır.
- Kullanıcı parolasını belirledikten sonra yol o hesap için kendiliğinden
  kapanır; herkes taşındığında uç pratikte ölür.
- Cihaz tanınmazsa (uygulama yeniden kurulmuş, bildirim izni kapalı) ekran
  kullanıcıyı e-posta ile şifre sıfırlamaya yönlendirir.

Değerlendirilip **reddedilen** seçenek: yalnızca e-posta adresini yazmanın
yeterli olması. Kullanıcı deneyimi en kısası olurdu ama adresi bilen herkesin
hesabı ele geçirmesi anlamına gelirdi.

### Dosya deposu

`{STORAGE_ROOT}/{bucket}/{couple_id}/{uuid}-dosya.ext` düzeninde disk.
İstemci dosyaya doğrudan erişmez: backend HMAC imzalı, süreli, tek bir işleme
ve tek bir yola bağlı **bilet** üretir. Bucket başına boyut ve MIME kuralları
Supabase'deki bucket tanımlarıyla birebir aynı.

`avatars` bucket'ı biletsiz okunabilir — Supabase'de de `public` idi ve profil
fotoğrafının kısa ömürlü bilete bağlanması her açılışta yeniden indirmeye yol
açardı. Yol içindeki UUID tahmin edilemez.

### Zamanlanmış işler

pg_cron + pg_net yerine ayrı bir scheduler container'ı `/internal/jobs/*`
uçlarını tetikliyor. Saatler pg_cron dönemindekiyle aynı. Kazanç: işler
loglanabiliyor, elle tekrar çalıştırılabiliyor ve hata verdiğinde görünür
oluyor.

### Yayın

80/443 portlarını `/srv/edge` altındaki **paylaşılan Caddy** tutuyor; Ornek Uygulama
ve Darling'e aynı anda hizmet ediyor. Her uygulama kendi Docker ağında;
`edge` adlı harici ağ üzerinden kenara bağlanıyorlar. Böylece iki uygulama
birbirinin reposunu bilmek zorunda kalmıyor.

## Sonuçları

**Kazanılan**
- Tek sağlayıcı bağımlılığı yerine tek sunucu: veri, kimlik ve dosyalar aynı
  yerde, tek yedekleme ve tek geri dönüş prosedürüyle.
- Zamanlanmış işler görünür ve elle tetiklenebilir.
- Şema ve iş mantığı, sağlayıcıya özgü kavramlardan (RLS, PostgREST dili,
  storage policy'leri) arındı.

**Kabul edilen bedel**
- Yedekleme, güncelleme ve izleme artık bizim işimiz. Deploy betiği her
  yayından önce veritabanı yedeği alıyor ve başarısızlıkta geri dönüyor.
- Mevcut mobil kurulumların oturumu bir kez geçersiz kalır ve kullanıcılar bir
  kez yeni parola belirler (yukarıdaki sahiplenme akışı). Kimlik sağlayıcısı
  değiştiği için bu kaçınılmazdı.
- Medya için VPS diski (şu an 25 GB boş). Depolama katmanı dar bir arayüzün
  arkasında; S3 uyumlu bir arka uca geçiş tek implementasyon değişikliği.

## Doğrulama

- Baseline şema ↔ türetilen şema: 251 nesnede fark yok.
- 449 backend testi geçiyor; 38'i gerçek PostgreSQL'e karşı koşuyor ve
  bunlardan biri `InMemoryStore` ile `DatabaseStore`un aynı senaryoda aynı
  gözlemlenebilir sonucu ürettiğini doğruluyor.
- Göç betiği gerçek Supabase verisiyle yerel bir veritabanına koşuldu:
  13 tabloda satır sayıları eşit, 5 medya dosyasının SHA-256'sı birebir aynı,
  taşınan çift ve anıları uygulamada doğru açıldı.
- Mobil: lint, tsc, 18 test, expo-doctor 18/18, Android + iOS bundle export.
- Üretim yığını sunucuda ayağa kaldırıldı; kayıt → oturum → imzalı yükleme →
  anı → imzalı indirme → hesap silme zinciri uçtan uca çalıştı, biletsiz
  erişim 403 verdi, `/docs` üretimde kapalı.

## İlgili

- [ADR-001 — BFF pattern](ADR-001-bff-pattern.md) (geçerliliğini koruyor)
- [ADR-002 — Web auth callback katmanı](ADR-002-web-auth-callback-layer.md)
  (sayfalar korundu, Supabase yerine kendi API'mize bağlandı)
- `docs/deploy/2026-09-06-supabase-cikis-ve-vps-deploy-plani.html` — geçiş planı
- `docs/runbooks/self-host-vps.md` — işletim adımları
