# Mobil akış güvenilirliği ve kapsamı

Bu belge `codex/akici-davet-ve-ani-akislari` dalındaki uygulamayı açıklar. Kaynak ve yerel test doğrulaması, yeni API/migration yayını veya yeni APK'nın telefonda doğrulanması anlamına gelmez. Önceki denetim HTML'leri tarihçe olarak korunur.

## Mimari ve veri sınırı

Mobil istemci yalnız kendi FastAPI BFF API'siyle konuşur. Kimlik doğrulama kendi JWT/yenilenen refresh token akışını kullanır. PostgreSQL üretim deposu `DatabaseStore`, yerel test deposu `InMemoryStore` aynı protokol ve Pydantic sözleşmesini uygular; mobilde ikinci bir veri mimarisi kurulmadı.

`0003_memory_write_operations.sql`, create/append işlemlerinin kimliğini ve gövdesini sunucuda eşler. Aynı kimlik ve aynı gövde güvenle tekrar edilir; farklı gövde aynı işlem olarak kabul edilmez. Yeni `0004_memory_search_paging.sql` eklemeli arama/sıralama indekslerini içerir; yayın sürecinde ayrıca uygulanmalıdır.

## Arama, hız ve güncellik

- Akışta boş, filtreli ve dolu durumda görünen **Anı Ekle** düğmesi vardır. Kartların her girişte beklediği uzun kademeli gecikme kaldırıldı.
- Arama 300 ms bekletilerek API'ye gider; yalnız indirilmiş sayfalarda aramaz. `q` metin alt dizesidir, Türkçe büyük/küçük harf eşlemesi kullanır; `%`, `_` ve `\` joker değildir. Fotoğraf/video/not filtresi sunucuda uygulanır.
- Sayfalar 20 kayıttır; API sınırı 1–100, sıra `happened_at DESC, id DESC` şeklindedir. PostgreSQL kapsam/sıralama ve `pg_trgm` indekslerini kullanır. Filtreler ayrı query anahtarına eklenirken ortak `memories` kökü ve gizlilik epoch kontrolü korunur. Yanıtta toplam kayıt sayısı veya cursor yoktur.
- Harita API'si en fazla 500 kayıt gösterir; bütün arşivin haritada eksiksiz yüklendiği iddia edilmez. Harita çizimi GPS sonucunu beklemez. Konum izni yalnız açık kullanıcı eylemiyle istenir; mevcut izin varsa isteğe bağlı GPS okuması yapılabilir ve bekleme 8 saniyeyle sınırlıdır.
- Gerçek arka plan → ön plan geçişinde ağ kapısı **focus açılmadan önce** kapanır. Partner kapsamı doğrulanınca bekleyen özel işlemler açılır; değişmiş kapsamın eski işlemleri epoch kontrolünden geçemez. Gerçek geçiş kısa tekrar kontrolü beklemesine takılmaz; aynı olay kümesi tek uçuşu paylaşır. Sürekli veri yoklaması yoktur.
- Aynı kapsamın önbellekteki hedef/dashboard verileri yenileme hatasında görünür kalır ve tekrar deneme sunulur. Hesap/partner değişiminde eski kapsam görünür tutulmaz. Uzun akışta çok sayıda sayfa açılmışsa React Query yenilemesi bu sayfaları sırayla yeniden isteyebilir; sayfa başına sınır bütün arşiv için tek istek garantisi değildir.

## Taslak, dosya ve tekrar deneme

Create ve detaydan medya ekleme aynı `memorySubmission` denetleyicisini kullanır. Eşzamanlı ikinci dokunma yeni akış başlatmaz; son append yanıtına kadar işlem beklenir. Seçim en fazla 10 dosya/batch, anı başına toplam en fazla 30 dosyadır; sunucu son sınırın otoritesidir.

Taslak metaverisi mevcut hibrit `secureStorage` ile şifrelenir. Fotoğraf/video baytları JSON veya SecureStore içine konmaz; uygulamanın özel dosya alanına kopyalanır. Bir create ve bir append taslağı tutulur. Başka anının yarım append'i açıldığında üzerine yazılmaz; o anıya dönüş sunulur.

Her slot iki bağımsız şifreli journal kaydı arasında artan revision ile dönüşümlü yazılır. Yeni anahtar/şifreli metin yazımı kesilirse önceki journal okunabilir. Uzak yazımdan **önce** değişmez gövde, `client_operation_id`, bilinen anı kimliği, yüklenmiş yollar ve eklenmiş dosyalar kaydedilir. Yanıt kaybolduğunda süreç yeniden başlasa da aynı istek kontrol edilir; doğrulanmış yüklemeler tekrarlanmaz. Belirsiz işlemin kimliği düzenleme nedeniyle döndürülmez.

Yalnız doğrulanmış kullanıcı/partner kapsamı taslağı yükler. İlk oturum hidrasyonundaki henüz bilinmeyen kapsam, aynı kullanıcının diskteki taslağını körlemesine silmez. Gerçek çıkış/hesap/partner değişimi yerel yazma neslini anında kapatır; temizlik seri yürür ve geç yazılar yeni kapsama uygulanmaz. Saklama süresi son kayıttan itibaren 7 gündür. Yetim dosyalar temizlenir; geçerli iki journal'ın referans verdiği dosyalar eski kaynak dosya zamanına bakılarak silinmez.

Geri çıkış kaydedilmemiş içeriği açıklar ve onay ister. Başarılı kayıttan sonra zorunlu 1,2 saniye bekleme yoktur. Detayda gönderilmemiş yorum/düzenleme kalıcı taslak değildir; çıkış uyarısı bunların kaybolacağını belirtir. Sistem fotoğraf seçicisi gereksiz geniş galeri izni ön koşulu olmadan açık dokunmayla açılır.

Video oynatıcı açık oynat eyleminde oluşturulur; oynat/duraklat, tam ekran, yükleme/hata ve bağlantıyı yenileme yolu sunar. Ekran odağı kaybolduğunda veya uygulama arka plana geçtiğinde durur. Özel video diske oynatıcı önbelleği olarak alınmaz. API dosya sunumunda GET Range/206/416 desteklenir; HEAD desteklenmez (405). Bu değişiklik sunucu yükleme gövdesinin RAM'de tamponlanmasını kaldırmaz; sunucuda uçtan uca streaming upload uygulanmış değildir.

## Davet, hesap ve kararlar

Davetin HTTPS adresi sabit alan adı ve yoldur; kod fragment içinde taşınır. Bilinmeyen origin/yol, yinelenen parametre ve keyfi uygulama kanalları reddedilir. Açılış sayfası API isteği, otomatik yönlendirme veya otomatik eşleşme yapmaz; kullanıcı kodu kopyalar ya da uygulamayı açar. Alıcı ve gerçek süre kontrolü sunucuda yapılır.

Gelen davet yalnız bir niyet olarak şifreli saklanır, en fazla 24 saat tutulur; girişten sonra açık **Kodu Kullan** eylemi gerekir. Parola kurtarma gelen davetten önceliklidir. Gecikmiş hidrasyon, çıkış/kayıt/parola yanıtı daha yeni kurtarma akışını değiştiremez. Soğuk açılan başarılı sıfırlama ekranı girişe gerçek bir deklaratif geçiş yapar. Yeni parolalarda 8 Unicode karakter ve 72 UTF-8 bayt sınırı, eski giriş parolalarında ayrı doğrulama kullanılır.

`EXPO_PUBLIC_APP_VARIANT=preview` ile üretilen test daveti yalnız sabit `app=preview` fragmentini ve `bizimanilarimiz-test` açma şemasını seçer. Üretim varsayılanı ayrı kalır. Bu, doğrulanmış Universal/App Links veya mağaza kurulum bağlantısı değildir. Davet gönderen ekran yalnız öndeyken en fazla iki dakika kabul kontrolü yapar; ardından elle yenileme vardır.

Bildirim başlangıcı OS izni istemez. Profil açık izin/ayarlar/tekrar deneme sunar; izin, servis erişimi ve gerçek teslimat aynı şey sayılmaz. Test sürümünde push'un kapalı olduğu açıkça belirtilir. Hedef/özel gün silme onaylıdır. Bağlantı geri yükleme açıklaması, arşiv öncesi kişisel anıların özel kaldığını ve ayrılık döneminde oluşturulan solo anıların ortak alana taşınacağını belirtir.

## Yerel fikirler ve Android widget

26 özgün Türkçe etkinlik fikri cihazla gelir. Süre, ev, düşük bütçe ve uzaktan filtreleri birlikte uygulanır; ilk altı karttan sonra kullanıcı daha fazlasını açar. Seçim yalnız mevcut hedef formunu doldurur; **Ekle** denmeden kayıt yoktur. Yeni servis, AI çağrısı veya ek katalog sorgusu yoktur. Tarih/konum uydurulmaz; önerilen süre ve bütçe tahmindir.

Android geri sayım widget'ı varsayılan kapalıdır ve kullanıcı/çift kapsamı için açık tercih gerektirir. Native snapshot yalnız hedef tarih, saat dilimi ve geçerlilik zamanlarını içerir; ad, anı metni, fotoğraf veya hesap kimliği içermez. Gizlilik sınırında nesil kontrolü eski native yazıyı engeller ve görüntüyü temizler. Snapshot en fazla 24 saat geçerlidir; sonraki native çizimde süresi dolmuş veri yerine uygulamayı açma çağrısı gösterilir.

Widget kapalıyken ek sorgu açmaz; açıkken dashboard önbelleğini kullanır, eksikse ön plan döngüsü başına en fazla bir fetch yapar. Widget arka planda ağ isteği veya sürekli JS zamanlayıcısı çalıştırmaz. Gün/saat/saat dilimi olayları ve Android widget güncellemesi takvim hesabını yeniler; tam zamanlama launcher/OS'ye bağlıdır. Ana ekrana ekleme son kararı kullanıcıya aittir. Bu native widget iOS özelliği değildir.

## Doğrulama sınırı

Kaynak değişiklikleri TypeScript/lint, gerçek PostgreSQL backend testleri, mobil/web testleri, gerçek React Query retryer ile yaşam döngüsü sınamaları ve bağımsız kod incelemeleriyle doğrulanır. Kesin test sayısı ilgili çalıştırma raporuna aittir; farklı agent aşamalarındaki sayılar toplanmaz.

Yeni kaynak için APK/cihaz doğrulaması ayrıca gerekir: süreç öldürme ve dosya kurtarma, gerçek video/seek, davetin iki hesapta kullanımı, widget'ın launcher/çıkış/gün değişimi ve konum izinleri. Eski test APK'sındaki sonuçlar bu yeni özelliklerin testi sayılmaz. Fiziksel telefon FPS'i, gerçek push teslimatı ve kesin pil tüketimi ölçülmüş değildir.
