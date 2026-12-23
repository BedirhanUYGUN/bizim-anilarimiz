# Web: uygulama daveti ve hesap bağlantıları

`https://bizimanilarimiz.example.com` için derleme gerektirmeyen statik katman.
Mobil uygulama ve bu sayfalar kendi FastAPI API'mizle çalışır; Supabase Auth kullanılmaz.

- `/reset-password.html`: e-postadaki tek kullanımlık token ile API'de yeni parola belirler.
- `/verify-email.html`: API üzerinden e-posta doğrulamasını tamamlar.
- `/invite.html` veya Cloudflare'ın temiz `/invite` yolu: daveti açıkça uygulamaya aktarır.
- `/`: tanıtım; ayrıca gizlilik, kullanım koşulları ve çocuk güvenliği sayfaları vardır.

## Davet bağlantısı

Örnek (gerçek bir davet değildir):

`https://bizimanilarimiz.example.com/invite.html#code=ABCDE12345&expires=1893456000000`

Kod tam 10 büyük harf/rakamdır. Kod ve isteğe bağlı milisaniye cinsinden son kullanım
zamanı yalnız fragment'tadır; HTTP query, e-posta veya oturum token'ı kullanılmaz.
Sayfa davet için ağ isteği, analitik, haricî font veya otomatik yönlendirme yapmaz.
Kullanıcı Kodu Kopyala veya Uygulamayı Aç seçer. Kodun sunucudaki alıcı, süre ve
kullanılma denetimleri uygulamanın açık Kodu Kullan işleminde yürütülür.

Ana düğme normal davette `bizimanilarimiz://pairing#...` bağlantısını açar.
(Bu depoda test şeması tanımlı değildir; kullanmak için `app.json` içindeki `scheme` alanına eklenmelidir.)
`EXPO_PUBLIC_APP_VARIANT=preview` ile derlenen ayrı Android Test uygulaması,
paylaştığı HTTPS bağlantısının fragment'ına yalnız genel `app=preview` ipucunu ekler.
Bu davetin ana düğmesi **Test Sürümünü Aç** olur ve yalnız
`bizimanilarimiz-test://pairing#code=...` açar; kanal native URI'ye taşınmaz.
Normal davette test düğmesi gösterilmez. Bilinmeyen veya tekrarlı kanal reddedilir;
keyfî scheme seçilemez. Uygulama yüklü değilse kurulum bağlantısı gönderenden istenir;
doğrulanmış Play/App Store adresleri bulunmadığı için sahte indirme düğmesi yoktur.

Uygulama, güvenilir host ve tam yolu doğrular. Giriş/kayıt gerekirse bekleyen kodu
şifreli yerel depoda en fazla 24 saat saklar, sonra eşleşme formuna hazır getirir.
Otomatik kabul yoktur. Şifre sıfırlama önce gelir; kabul, vazgeçme veya süre dolması
bekleyen niyeti temizler. Yerel zaman yalnız arayüz içindir; sunucu son yetkilidir.

## Cloudflare Pages

| Ayar | Değer |
|------|-------|
| Build command | Boş |
| Output / publish directory | `web` |
| Root directory | Repo kökü |
| Custom domain | `bizimanilarimiz.example.com` |

`js/api-config.js` yalnız genel API ve uygulama adreslerini içerir. Gizli anahtar,
JWT imzalama anahtarı veya kullanıcı token'ı kaynaklara eklenmez. `_headers`, davet
ve hesap bağlantılarında no-store/noindex uygular; davette referrer kapalıdır.
`example.com` adresleri örnektir. Yayımlamadan önce `js/api-config.js`,
`js/invitation-links.mjs` ve `_headers` içindeki adresleri kendi alan adınla değiştir.

## Kontrol

Repo kökünden `node --test web/js/*.test.mjs` veya `mobile` içinden `npm test`.
Testler fragment ayrıştırma, bozuk/yabancı host, süre, parola UTF-8 bayt sınırı ve
kopyalama/uygulamayı açma eylemlerini canlı API'ye yazmadan doğrular. Strict davet
ayrıştırıcısı localhost/file URL'lerini gerçek davet olarak kabul etmez.

Yeni parolalar sunucuyla aynı en az 8 Unicode karakter ve en fazla 72 UTF-8 bayt
sözleşmesini kullanır. Mevcut parolayla giriş yeni parola politikasına zorlanmaz.

## Sonraki aşama: Universal Links / Android App Links

Şu an HTTPS bağlantısı web sayfasını, kullanıcı dokununca custom scheme uygulamayı
açar. Doğrulanmış Universal/App Links yapılandırılmış gibi sunulmaz. Üretim Android
imza SHA-256 parmak izi, Apple Team ID ve bundle yetkileri doğrulanmadan
`.well-known/assetlinks.json`, `apple-app-site-association`, `intentFilters` veya
`associatedDomains` yayımlanmaz. Test APK'sının debug imzası üretim için kullanılmaz.
