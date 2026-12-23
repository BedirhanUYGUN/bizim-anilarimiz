# Mimari

## Çalışan yığın

FastAPI, mobil istemciye BFF olarak hizmet verir. `DatabaseStore`, PostgreSQL 17'ye `psycopg` bağlantı havuzuyla erişir. Auth, imzalı disk deposu ve scheduler kendi kodumuzdadır; Supabase ve Render çalışma bağımlılığı değildir. Geçiş kararı: [ADR-003](adr/ADR-003-self-hosted-stack.md).

Üretim verisi Docker'ın `darling_pgdata` ve `darling_storage` volume'lerinde tutulur. API yalnız ortak Caddy üzerinden HTTPS ile açılır; PostgreSQL dışarıya port açmaz. Web `web/` dizininden Cloudflare Pages ile yayımlanır. E-posta Resend'e, etkin push gönderimi Expo Push'a gider.

## Kimlik ve yetki

`POST /auth/register` ve `POST /auth/login` kendi access/refresh oturumumuzu üretir. Access token HS256 JWT'dir; refresh token veritabanında özeti saklanarak döndürülür. Access token oturum sürümünü (`users.session_version`) taşır; her istekte kullanıcı kaydıyla karşılaştırılır ve şifre değişince eski token'lar hemen geçersiz olur. Parolalar bcrypt ile özetlenir. `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email` ve `/auth/change-password` aynı API'nin parçalarıdır. E-posta doğrulamasının zorunluluğunu sunucu ayarı belirler.

Mobil oturumu mevcut şifreli saklama soyutlaması korur. Aktif kullanıcı/çift kapsamı değişince özel query cache, taslak ve widget nesilleri kapanır. Auth yanıtı daha yeni bir hesap veya kurtarma akışını ezemez. Dev fallback üretimde kapalıdır; üretimde geçerli Bearer oturumu gerekir.

Veritabanına yalnız backend bağlanır. Yetki kararları store katmanında kullanıcı/aktif çift kapsamıyla uygulanır. Başka kullanıcının solo anıları çift üyeliğiyle açılmaz. Yeni sorgu bu filtreleri atlayamaz; Supabase RLS veya `auth.uid()` kullanılmaz.

## Şema, dosyalar ve işler

Güncel şema `backend/db/migrations/` altındadır. `scripts/migrate.py` uygulanmış dosyaların checksum'ını kontrol eder; yeni değişiklik yeni dosya olur. `supabase/migrations/` uygulanmayan tarihçedir. `0003` anı yazma işlem kimliklerini, `0004` arama/sıralama indekslerini ve `pg_trgm` uzantısını, `0005` oturum sürümünü, geri bağlanma isteklerini ve kişi başına depolama kaydını ekler.

Dosyalar `STORAGE_ROOT` altında bucket/kapsam/yol düzeninde saklanır. Backend süreli, işleme ve yola bağlı HMAC bileti üretir. Özel medya için imzalı erişim gerekir; avatarların herkese açık okuma sözleşmesi korunur. GET indirme `FileResponse` ve byte-range kullanır; HEAD desteklenmez. Yükleme bileti bayt sınırını ve içerik türünü de imzalar; gövde parça parça `.part` dosyasına yazılır, ilk baytlardan tür denetlenir. Kişi başına kota ve en az boş disk alanı bilet verilirken ve yükleme sırasında uygulanır. Eşzamanlı yükleme sınırı API süreci içinde tutulur; uvicorn birden fazla süreçle çalıştırılacaksa veritabanına taşınmalıdır.

Scheduler container'ı `backend/scripts/scheduler.py` ile iç uçları tetikler; pg_cron/pg_net yoktur. Bildirim dağıtımı, kapsül açma, nostalji, yetim dosya, davet ve token temizliği buradadır. İşler `INTERNAL_JOB_TOKEN` ile korunur.

## Başlıca mobil yüzeyler

| Yüzey | Kaynak / API |
|---|---|
| Hesap | `mobile/app/(auth)/`; `/auth/*` |
| Davet / geri yükleme | `mobile/app/(protected)/pairing.tsx`; `/pair-invites*`, `/couple*` |
| Anı oluşturma / detay | `mobile/app/(protected)/create-memory.tsx`, `memory-detail.tsx`; `/uploads/presign`, `/memories*` |
| Akış / harita | `mobile/app/(protected)/(tabs)/feed.tsx`, `map.tsx`; `/memories`, `/memories/map` |
| Hedefler / dashboard | `mobile/app/(protected)/(tabs)/bucket.tsx`, `dashboard.tsx`; `/bucket-list*`, `/dashboard`, `/nudges/think-of-you` |
| Özel gün / kapsül / profil | `mobile/app/(protected)/special-dates.tsx`, `capsules.tsx`, `profile.tsx`; `/special-dates*`, `/future-capsules*`, `/me`, `/devices*` |

Bunlar route aileleridir; tüm HTTP yöntemlerinin listesi değildir. Alanlar ve gerçek HTTP yolları için Pydantic/route kaynakları ve [API sözleşmesi](api-surface.md) esas alınır.

## Akıcılık ve geri kazanım

Anı listesi 20 kayıt/sayfa, sunucuda metin/medya filtresi ve 300 ms arama beklemesi kullanır. Harita GPS yanıtını beklemez. Create/append aynı işlem kimliğini ve değişmez gövdeyi tekrar ederek kayıp yanıt sonrası çift kayıt riskini önler. Şifreli iki journal slotu ve uygulamaya özel medya dosyaları süreç kapanınca taslağı kurtarır.

HTTPS davet kodu fragmentte taşınır; web otomatik eşleştirme yapmaz. Mobil giriş/kayıttan sonra niyeti korur, açık kabulü bekler. Yerel fikirler ek API/katalog servisi kullanmaz. Android widget açık tercih sonrası kısa ömürlü yerel snapshot ile çizilir; arka planda ağ kullanmaz. [Akış ayrıntıları ve sınırları](flow-reliability.md).

## Zaman ve gözlemlenebilirlik

Kapsül açılış günü, oluşturanın profil saat diliminde gece yarısı olarak UTC'ye çevrilir; geçersiz/boş saat diliminde Europe/Istanbul kullanılır. Diğer tarih kararları ilgili store/sözleşmeye göre değerlendirilir; bütün tarih alanlarının aynı saat dilimi kuralına uyduğu varsayılmaz. Widget snapshot saat dilimiyle takvim farkı hesaplar.

`X-Request-ID` backend logları ve istemci `ApiError.requestId` alanını bağlar. Store işlemleri merkezi tracing ile, mobil/web hataları `/client-errors` ile raporlanabilir. Bu altyapı dışarıdan uptime/kapasite alarmı veya otomatik offsite yedek doğrulaması yapıldığı anlamına gelmez.

## Test ve işletim

Gerçek PostgreSQL testleri, store paritesi, mobil/web testleri, lint/typecheck ve Android/iOS bundle export CI'da çalışır. Bundle export, fiziksel cihaz veya iOS native testinin yerine geçmez. Main push'u başarılı CI sonrası VPS yayını tetikler. Deploy öncesi DB yedeği vardır; düzenli DB+medya/offsite yedek ve geri yükleme izleme ayrıca doğrulanmalıdır.

[Güncel yayın/kalan kontroller](release-readiness.md), [VPS runbook](runbooks/self-host-vps.md).
