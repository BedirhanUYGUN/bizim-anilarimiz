<p align="center">
  <img src="docs/assets/logo-placeholder.png" alt="Bizim Anılarımız" width="120" />
</p>

<h1 align="center">Bizim Anılarımız</h1>

<p align="center">
  <strong>Sadece ikinize ait bir dijital dünya.</strong><br />
  Anılarınızı biriktirin, birlikte keşfedin, hiçbir anı kaybolmasın.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/React_Native-0.79-61DAFB?logo=react&logoColor=white" alt="React Native" />
  <img src="https://img.shields.io/badge/Expo-53-000020?logo=expo&logoColor=white" alt="Expo" />
  <img src="https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Supabase-PostgreSQL-3FCF8E?logo=supabase&logoColor=white" alt="Supabase" />
</p>

---

## Ne Bu?

**Bizim Anılarımız**, çiftlerin birlikte yaşadıkları anıları tek bir yerde toplaması, paylaşması ve birbirlerine küçük sürprizler bırakması için tasarlanmış bir mobil uygulamadır.

Sosyal medya herkes için. Bu uygulama sadece ikiniz için.

---

## Ne Yapabilirsiniz?

### Anı Zaman Tüneli

Birlikte yaşadığınız anları fotoğraf, video ve notlarla kaydedin. Her şey kronolojik bir zaman tünelinde toplanır — ilk kahvenizden bugüne kadar. Anılarınıza yorum bırakabilir, o güne dair hissettiklerinizi ekleyebilirsiniz.

### Anı Haritası

Tüm anılarınız harita üzerinde pinlerle görünür. Hangi şehirde ne yaşadığınızı, nerede kahvaltı ettiğinizi, tatilde hangi köşeleri keşfettiğinizi bir bakışta görün.

### Bucket List

Birlikte yapmak istediğiniz her şeyi listeleyin. Gidilecek yerler, deneyimler, hayaller... Bir hedefi tamamladığınızda fotoğraflı kanıtla işaretleyin — bucket list böylece aynı zamanda bir anı defterine dönüşür.

### Zaman Kapsülü

Geleceğe mesaj bırakın. Belirlediğiniz tarihe kadar kilitli kalır, kimse açamaz. Yıl dönümünüze, doğum gününe veya rastgele bir güne sürpriz mesajlar saklayın.

### Özel Günler ve Geri Sayım

Yıl dönümü, ilk öpücük, tanışma günü... Önemli tarihlerinizi ekleyin ve her birine geri sayım yapın. Dashboard'da en yaklaşan özel günleriniz her zaman görünür.

### İlişki Sayacı

Birlikte kaç gün, kaç saat, kaç yıl geçirdiğinizi anlık olarak görün. Küçük ama gülümseten bir detay.

### "Seni Düşünüyorum"

Tek dokunuşla partnerinize bir bildirim gönderin. Mesaj yok, açıklama yok — sadece _"Seni düşünüyorum"_. Bazen bu kadarı yeter.

### Nostalji Bildirimleri

Bir yıl önce bugün ne yaşamıştınız? Uygulama bunu hatırlar ve size bildirim olarak gönderir.

---

## Nasıl Çalışır?

1. **Hesap oluşturun** — Email adresiniz ve şifrenizle kayıt olun
2. **Emailinizi doğrulayın** — Gelen doğrulama bağlantısına tıklayın, ardından uygulamada giriş yapın
3. **Eşleşin** — 6 haneli bir davet kodu oluşturun, partneriniz bu kodu girerek eşleşsin
4. **Başlayın** — Artık ikinize özel alanınız hazır, anı paylaşmaya başlayabilirsiniz

Tüm verileriniz çift bazlı izole edilir. Kimse sizin anılarınıza erişemez.

---

## Kurulum

### Gereksinimler

- Python 3.11+
- Node.js 18+
- Bir [Supabase](https://supabase.com) hesabı (ücretsiz plan yeterli)
- Mobil test için [Expo Go](https://expo.dev/go) uygulaması veya emulator

### 1. Projeyi indirin

```bash
git clone https://github.com/<your-username>/Darling-Memory.git
cd Darling-Memory
```

### 2. Supabase'i hazırlayın

Supabase'de yeni bir proje oluşturun. SQL Editor'a gidin ve `supabase/migrations/` altındaki dosyaları sırasıyla çalıştırın:

```
01_core_schema.sql
02_scheduled_jobs.sql
03_storage_policies.sql
04_pair_invites_invitee_email.sql
05_memory_delete_policies.sql
06_solo_memories.sql
07_drop_daily_questions.sql
```

Dashboard'dan **Project URL**, **anon key**, **service role key** ve **JWT secret** bilgilerini alın.

### 3. Ortam değişkenlerini ayarlayın

```bash
cp .env.example .env
```

`.env` dosyasını açıp Supabase bilgilerinizi girin. Hangi değişkenin ne olduğu `.env.example` içinde açıklanmıştır.

### 4. Backend'i çalıştırın

```bash
cd backend
python -m venv .venv

# macOS / Linux
source .venv/bin/activate
# Windows
.venv\Scripts\activate

pip install -e ".[dev]"
uvicorn app.main:app --reload
```

Backend `http://localhost:8000` adresinde çalışacaktır.

Fiziksel telefonla test ederken backend'i LAN üzerinden erişilebilir başlatın:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Bilgisayarınızın yerel IP adresini bulun ve `mobile/.env` içindeki API adresini buna göre ayarlayın:

```env
EXPO_PUBLIC_API_URL=http://<bilgisayar-ip-adresi>:8000
EXPO_PUBLIC_AUTH_WEB_BASE_URL=https://bizimanilarimiz.example.com
```

Örnek: bilgisayar IP'niz `192.168.1.10` ise `EXPO_PUBLIC_API_URL=http://192.168.1.10:8000` kullanın. Telefon ve bilgisayar aynı Wi-Fi ağında olmalı. `.env` değiştikten sonra Expo dev server'ı yeniden başlatın; sorun devam ederse cache temizleyin:

```bash
npx expo start -c
```

Android native build (`npx expo run:android`) kullanıyorsanız `mobile/app.json` içindeki `android.usesCleartextTraffic` ayarı HTTP geliştirme backend'i için açık olmalıdır. Bu ayar değiştikten sonra uygulamayı yeniden build edin.

> **Not:** Supabase bilgileri girilmezse backend otomatik olarak geliştirme modunda (in-memory) çalışır. Supabase hesabı olmadan da deneyebilirsiniz.

### 5. Mobil uygulamayı çalıştırın

```bash
cd mobile
npm install
npm run start
```

Expo Go ile QR kodu okutun veya emulator kullanın:

```bash
npm run android
npm run ios
```

### 6. Production'a almak istiyorsanız

- `.env` dosyasında `AUTH_DEV_FALLBACK_ENABLED=false` yapın
- `.env` dosyasında güçlü bir `INTERNAL_JOB_TOKEN` tanımlayın
- Backend'i bir platforma deploy edin (Railway, Render, Fly.io vb.)
- `EXPO_PUBLIC_API_URL`'i production backend adresinize güncelleyin
- Push bildirimler için APNs/FCM sertifikalarını yapılandırın
- Zamanlanmış bildirimler için Supabase tarafında `notification_dispatch_url` ve `notification_dispatch_token` Vault secret'larını tanımlayın; migration `20_schedule_notification_dispatch.sql` bu endpoint'i `pg_cron + pg_net` ile her 5 dakikada bir tetikler
- `eas build` ile production build alın

---

## Teknik Genel Bakış

Monorepo yapısında üç katman:

- **`mobile/`** — React Native + Expo + TypeScript ile yazılmış mobil istemci
- **`backend/`** — FastAPI (Python) ile yazılmış BFF (Backend For Frontend) katmanı — mobil ile veritabanı arasındaki köprü
- **`supabase/`** — PostgreSQL şeması, satır seviyesinde güvenlik politikaları (RLS) ve zamanlanmış görevler

Mobil uygulama Supabase ile doğrudan konuşmaz, tüm iş mantığı backend'de merkezileştirilir. Veriler çift bazlı RLS ile izole edilir — bir çift yalnızca kendi verisini görebilir.

---

## Lisans

Bu proje [Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/) lisansı ile lisanslanmıştır.

Kısaca:
- **Kullanabilirsiniz** — kopyalayabilir, dağıtabilir, değiştirebilirsiniz
- **Atıf verin** — orijinal projeye referans verin
- **Ticari kullanım yasaktır** — bu projeyi ticari amaçla kullanamazsınız

Detaylar için [LICENSE](LICENSE) dosyasına bakın.
