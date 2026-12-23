<p align="center"><img src="docs/assets/logo.png" alt="Bizim Anılarımız logosu" width="160" /></p>
<h1 align="center">Bizim Anılarımız</h1>
<p align="center">Çiftler için özel anı günlüğü: React Native uygulaması ve kendi sunucunda çalışan FastAPI + PostgreSQL backend'i.</p>
<p align="center"><a href="README.md">English</a> | <strong>Türkçe</strong></p>

<p align="center">
  <img src="docs/assets/timeline.jpg" alt="Arama ve medya filtreleriyle anı akışı" width="23%" />
  <img src="docs/assets/goals.jpg" alt="Ortak hedef listesi" width="23%" />
  <img src="docs/assets/dashboard.jpg" alt="İlişki sayacı ve özel günlerin olduğu panel" width="23%" />
  <img src="docs/assets/capsules.jpg" alt="Kilitli zaman kapsülleri" width="23%" />
</p>
<p align="center"><sub>Anı akışı, hedefler, panel ve zaman kapsülleri. Görüntüler web önizlemesinden alındı; hesaplar ve resimler uydurmadır.</sub></p>

İki kişi hesaplarını eşleştirir ve tek bir anı akışını paylaşır. Mobil uygulama yalnız kendi API'siyle konuşur; hesaplar, dosyalar ve zamanlanmış işler aynı sunucudaki yığında çalışır.

## Ne yapar

- **Anı akışı:** yorum yapılabilen fotoğraf, video ve notlar; metin araması ve medya filtreleri.
- **Harita:** konumu olan anılar harita üzerinde.
- **Hedefler:** ortak yapılacaklar listesi ve başlangıç için hazır etkinlik fikirleri.
- **Zaman kapsülleri:** seçilen tarihe kadar kilitli kalan mesajlar. O güne kadar partnere başlık bile gönderilmez.
- **Panel:** ilişki sayacı, özel günlere geri sayım ve "Seni Düşünüyorum" bildirimi.
- **Eşleşme:** kod veya bağlantıyla davet. Eşleşmeden önce de anı eklenebilir. Arşivlenen bağlantı, eski partnerin hesabı duruyorsa yalnız onun kabulüyle yeniden açılır.

## Mimari

```mermaid
flowchart LR
    App["Mobil uygulama<br/>Expo / React Native"] -->|"HTTPS, JWT"| API["FastAPI backend"]
    Web["Statik web sayfaları<br/>şifre sıfırlama, e-posta doğrulama"] --> API
    Scheduler["Zamanlayıcı container"] -->|"iç token"| API
    API --> DB[("PostgreSQL 17")]
    API --> Files[("Diskteki medya")]
    API -.->|isteğe bağlı| Ext["Resend e-posta<br/>Expo Push"]
```

Veritabanına yalnız backend bağlanır. Erişim kuralları tek yerdedir: store katmanı kullanıcı verisini geçerli kullanıcı ya da çiftle sınırlar. Ayrıntılar [docs/architecture.md](docs/architecture.md) dosyasında ve [karar kayıtlarında](docs/adr) bulunur.

## Teknik olarak öne çıkanlar

- **Supabase'den kendi sunucusuna geçiş.** Veri erişimi, kimlik doğrulama, dosya deposu ve zamanlanmış işlerin yerini bu depodaki kod aldı. [ADR-003](docs/adr/ADR-003-self-hosted-stack.md) nedenleri, bedelleri ve geçişte bulunan iki sessiz tip uyuşmazlığını anlatır.
- **Tekrar deneme kopya oluşturmaz.** Uygulama, göndermeden önce işlem kimliğini ve isteğin aynısını saklar. Backend bu kimliği anıyla aynı transaction içinde kaydeder; tekrar gelen istek ilk sonucu döndürür, aynı kimlikle farklı içerik `409` alır. Bkz. [migration](backend/db/migrations/0003_memory_write_operations.sql), [istemci mantığı](mobile/src/utils/memorySubmission.ts) ve [eşzamanlılık testleri](backend/tests/test_memory_write_operations.py).
- **İki depo, tek sözleşme.** Bellek içi depo ile PostgreSQL deposu aynı protokolü uygular. [Parite testi](backend/tests/test_db_store_integration.py) aynı senaryoyu ikisinde de çalıştırıp sonuçları karşılaştırır.
- **Dönen yenileme token'ı.** Her yenilemede token değişir ve yalnız özeti saklanır. Değiştirilmiş bir token yeniden kullanılırsa bütün oturumlar kapanır. Erişim token'ı oturum sürümünü taşır; şifre değişince hemen geçersiz olur. Bkz. [uçlar](backend/app/api/routes/auth.py) ve [token mantığı](backend/app/services/auth.py).
- **İmzalı dosya biletleri.** Özel dosyalar, tek işleme ve tek yola bağlı kısa ömürlü HMAC biletleriyle yüklenir ve indirilir. Yükleme bileti boyut sınırını ve içerik türünü de sabitler; dosyanın ilk baytları denetlenir. Bkz. [storage.py](backend/app/services/storage.py).
- **Android geri sayım widget'ı.** Kotlin ve Java ile yazılmış yerel bir [Expo modülü](mobile/modules/darling-countdown-widget). Varsayılan olarak kapalıdır, ağ isteği yapmaz; yalnız tarih, saat dilimi ve geçerlilik zamanlarını saklar, ad ya da başlık saklamaz.

## Hızlı başlangıç

Docker, Python 3 (tek bir komut için) ve Node.js 22 gerekir. Android derlemesi için ayrıca Android SDK ve JDK 17 gerekir.

### 1. Backend

```bash
git clone https://github.com/BedirhanUYGUN/bizim-anilarimiz.git
cd bizim-anilarimiz
cp .env.example .env
```

Boş duran dört sırrı üret. Komut bash ve PowerShell'de aynıdır, dolu değerlere dokunmaz. Sistemine göre `python` yerine `python3` ya da `py` yazman gerekebilir.

```bash
python -c "import re,secrets,pathlib; p=pathlib.Path('.env'); p.write_text(re.sub(r'(?m)^(POSTGRES_PASSWORD|JWT_SECRET|STORAGE_SIGNING_SECRET|INTERNAL_JOB_TOKEN)=$', lambda m: m[0]+secrets.token_urlsafe(48), p.read_text('utf-8')), 'utf-8')"
```

```bash
docker compose up --build
```

Bu komut PostgreSQL'i başlatır, migration'ları uygular, ardından API'yi ve zamanlayıcıyı açar. API `http://127.0.0.1:8000` adresinde, etkileşimli belgeleri `/docs` altındadır. Resend anahtarı girilmedikçe e-posta gönderilmez; kayıt olmak için gerekmez.

### 2. Mobil uygulama

```bash
cd mobile
cp .env.example .env
npm ci
npm run android
```

Derlemeden önce API adresini cihazına göre ayarla. İmzalı dosya bağlantıları `PUBLIC_API_BASE_URL` değerinden üretilir, bu yüzden iki değer aynı olmalıdır:

| Cihaz | `mobile/.env` içindeki `EXPO_PUBLIC_API_URL` ve kök `.env` içindeki `PUBLIC_API_BASE_URL` |
|---|---|
| Android emülatörü | `http://10.0.2.2:8000` |
| Aynı ağdaki gerçek telefon | `http://<bilgisayarının yerel IP adresi>:8000` |

Gerçek telefon için kök `.env` dosyasına `API_BIND=0.0.0.0` da ekle; API varsayılan olarak yalnız kendi bilgisayarından erişilebilir. Aynı dosyada `AUTH_DEV_FALLBACK_ENABLED=false` yap: geliştirme kolaylığı açıkken API'ye ulaşan herkes istediği kullanıcı gibi davranabilir. Kök `.env` değişince `docker compose up -d` çalıştır.

İsteğe bağlı ayarlar ve derleme notları:

- **Harita:** `GOOGLE_MAPS_ANDROID_API_KEY` isteğe bağlıdır. Yoksa Android derlemesinde harita yerine açıklama çıkar. Değişince uygulamayı yeniden derle.
- **Expo Go:** geri sayım widget'ı ve bildirimler Expo Go'da çalışmaz; `npm run android` ile oluşan geliştirme derlemesini kullan. Expo Go kendi harita anahtarını kullandığı için senin anahtarını sınamaz.
- **Bildirim:** varsayılan olarak kapalıdır. Adımlar [mobile/.env.example](mobile/.env.example) içindedir.
- **EAS bulut derlemesi:** `mobile/.env` buluta gönderilmez. Değişkenleri EAS'e ayrıca gir ve [mobile/eas.json](mobile/eas.json) içindeki örnek adresleri değiştir.

## Testler

Backend, sanal ortamla:

```bash
cd backend
python -m venv .venv
# macOS/Linux: source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -e ".[dev]"
python -m ruff check .
python -m pytest -q
```

`TEST_DATABASE_URL` tanımlı değilse PostgreSQL testleri atlanır. Bu testler tabloları boşaltır; onlara ayrı bir veritabanı ver. Yığın çalışırken depo kökünde:

```bash
docker compose exec db createdb -U darling darling_test
```

Sonra kök `.env` dosyasında şunu ayarlayıp pytest'i yeniden çalıştır:

```env
TEST_DATABASE_URL=postgresql://darling:${POSTGRES_PASSWORD}@127.0.0.1:5433/darling_test
```

Mobil lint, tip denetimi ve testler (web sayfalarının testleri dahil):

```bash
cd mobile
npm run ci
```

[GitHub Actions](.github/workflows/ci.yml) iki test takımını da çalıştırır, uygulamayı Android ve iOS için paketler ve Docker imajını derler.

## Klasör yapısı

```text
backend/
  app/            API uçları, şemalar ve servisler
  db/migrations/  PostgreSQL şeması
  scripts/        migration koşucusu ve zamanlayıcı
  tests/
mobile/
  app/            ekranlar (Expo Router)
  src/            API istemcisi, bileşenler, hook'lar ve durum
  modules/        yerel Android widget'ı
web/              davet, şifre sıfırlama ve e-posta doğrulama sayfaları
docs/             mimari notları ve karar kayıtları
```

## Bilinen sınırlar

- iOS uygulaması yerel olarak test edilmedi. CI yalnız JavaScript paketinin derlendiğini denetler.
- Bildirim teslimatı ve performans gerçek cihazda doğrulanmadı.
- Uçtan uca şifreleme yok. Sunucuyu işleten kişi, zaman kapsülleri dahil verileri okuyabilir.
- `npm audit` mobil bağımlılıklarda güvenlik açığı uyarıları veriyor.

## Bu depo hakkında

Git geçmişi yayın öncesinde temizlendi: kişisel bilgiler ve sunucuya özel dosyalar çıkarıldı, commit tarihleri korundu.

## Lisans

Telif hakkı 2026 Bedirhan Uygun. Kaynak kodu [PolyForm Noncommercial License 1.0.0](LICENSE) ile erişime açıktır (source-available). Ticari olmayan amaçlarla kullanabilir, değiştirebilir ve paylaşabilirsin; ticari kullanım yasaktır.
