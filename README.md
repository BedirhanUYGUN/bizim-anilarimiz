<p align="center"><img src="docs/assets/logo-placeholder.png" alt="Bizim Anılarımız" width="120" /></p>
<h1 align="center">Bizim Anılarımız</h1>
<p align="center"><strong>Sadece ikinize ait bir dijital dünya.</strong><br />Anılarınızı biriktirin, birlikte keşfedin.</p>

## Uygulama

Çiftlere özel fotoğraf, video ve not zaman tüneli; anı haritası, bucket list, zaman kapsülleri, özel günler ve ilişki sayacı. Eşleşmeden önce kendi anılarınızı hazırlayabilir, partnerinizi 10 karakterli kod veya paylaşılabilir bağlantıyla davet edebilirsiniz. 26 yerel etkinlik fikri mevcut hedef formunu doldurur; kayıt için açık onay gerekir. Android geri sayım widget'ı isteğe bağlıdır.

Bildirim altyapısı ve kategori tercihleri vardır; gerçek teslimat uygun build, sağlayıcı ayarları ve cihaz iznine bağlıdır. Mevcut yerel Android test APK'sında push kapalıdır.

## Güncel altyapı

Expo 54 / React Native 0.81 mobil istemci yalnız kendi FastAPI BFF API'mizle konuşur. Backend, VPS'teki PostgreSQL 17'ye `psycopg` ile bağlanır; JWT/yenilenen refresh token, imzalı disk deposu ve scheduler kendi kodumuzdadır. Yetki kontrolleri backend store katmanında kullanıcı/çift kapsamıyla uygulanır.

**Supabase ve Render çalışma bağımlılığı değildir.** `supabase/` eski şemanın dondurulmuş tarihçesidir; güncel migration'lar `backend/db/migrations/` altındadır. Eski bulut kaynaklarının abonelik/silme durumu ayrıca doğrulanmalıdır.

| Katman | Hizmet |
|---|---|
| API, veritabanı, medya, scheduler | Kendi VPS'imiz, Docker; TLS için paylaşılan Caddy |
| Web, hesap bağlantıları ve davet açılışı | `web/`, Cloudflare Pages |
| İşlemsel e-posta | Resend |
| Mobil push | Expo Push; Android/iOS sağlayıcı kimlik bilgileri gerekir |

API: [api.bizimanilarimiz.example.com](https://api.bizimanilarimiz.example.com). Web: [bizimanilarimiz.example.com](https://bizimanilarimiz.example.com).

## Yerel kurulum

Python 3.11+, Node.js 20 (`mobile/.nvmrc`) ve PostgreSQL 17 gerekir. Docker ile veritabanı, migration, API ve scheduler birlikte başlatılabilir. Android native build için Android SDK ve JDK 17 gerekir. Expo Go özel native widget'ı içermez; widget için standalone veya geliştirme build'i kullanın.

```bash
git clone https://github.com/BedirhanUYGUN/Darling-Memory.git
cd Darling-Memory
cp .env.example .env
```

`.env` geliştirme şablonudur. Docker için ayrıca `POSTGRES_PASSWORD` tanımlayın; `JWT_SECRET`, `STORAGE_SIGNING_SECRET` ve `INTERNAL_JOB_TOKEN` değerlerini yerel ortama uygun doldurun. Üretim sırlarını repoya koymayın.

```bash
docker compose up --build
```

API varsayılan olarak `http://127.0.0.1:8000`, PostgreSQL yalnız yerelde `127.0.0.1:5433` üzerinden açılır. Compose API'nin veritabanı adresini iç ağdaki `db:5432` olarak kurar.

Backend'i Docker dışında çalıştırmak için PostgreSQL'i hazırlayın ve `DATABASE_URL` ortam değişkenini o sunucuya ayarlayın:

```bash
cd backend
python -m venv .venv
# macOS/Linux: source .venv/bin/activate
# Windows PowerShell: .venv/Scripts/Activate.ps1
pip install -e ".[dev]"
python scripts/migrate.py --dry-run
python scripts/migrate.py
uvicorn app.main:app --reload
```

Migration komutu `DATABASE_URL` değerini işlem ortamından okur. `DATABASE_URL` yoksa yalnız geliştirme/test ortamında bellek içi depo kullanılabilir; bu depo kalıcı değildir. Üretimde PostgreSQL zorunludur.

Mobil için `mobile/.env` içinde test edilecek API adresini tanımlayın:

```env
EXPO_PUBLIC_API_URL=https://api.bizimanilarimiz.example.com
EXPO_PUBLIC_AUTH_WEB_BASE_URL=https://bizimanilarimiz.example.com
EXPO_PUBLIC_AUTH_DEV_FALLBACK_ENABLED=false
EXPO_PUBLIC_PUSH_NOTIFICATIONS_ENABLED=false
```

Yerel API ile fiziksel telefon testi için API'yi LAN'da dinletmek, telefonla aynı ağı kullanmak ve geliştirme build'inde HTTP erişimini açıkça yapılandırmak gerekir. Mobil `EXPO_PUBLIC_API_URL` ile backend `PUBLIC_API_BASE_URL` aynı erişilebilir API adresini hedeflemelidir; imzalı medya bağlantıları ikinci değerden üretilir. Üretim build'i HTTPS kullanır. Ortam adresi değişince yeni bundle/build üretin; önbelleğin eski adresi taşımadığını doğrulayın.

```bash
cd mobile
npm ci
npm run start
# Native Android kurulumu/build:
npm run android
```

## Test ve yayın

```bash
# backend/ içinde
python -m ruff check .
python -m pytest -q
# Gerçek PostgreSQL testleri için ayrı, silinebilir test DB'si:
# TEST_DATABASE_URL=postgresql://.../darling_test

# mobile/ içinde
npm run ci
```

GitHub Actions PostgreSQL testlerini, mobil lint/typecheck/test/export ve Docker build doğrulamasını çalıştırır. `main` push'u başarılı kontrollerden sonra VPS dağıtımını tetikler; web Cloudflare Pages Git entegrasyonuyla yayımlanır.

25 Ekim 2026 teslimatı, kalan cihaz/yayın kontrolleri ve eski servis temizliği: [Güncel durum ve kalan işler](docs/release-readiness.md). Teknik ayrıntılar: [Akış güvenilirliği](docs/flow-reliability.md), [mimari](docs/architecture.md), [proje haritası](docs/project-map.md), [VPS runbook](docs/runbooks/self-host-vps.md).

## Lisans

[Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/): atıfla kullanabilir, kopyalayabilir, dağıtabilir ve değiştirebilirsiniz; ticari kullanım yasaktır. Ayrıntılar: [LICENSE](LICENSE).
