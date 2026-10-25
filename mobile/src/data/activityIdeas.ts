import type { BucketItemCreate } from "../types/api";

export type ActivityIdeaTag = "quick" | "home" | "low-budget" | "distance";
export type ActivityIdea = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly minutes: number;
  readonly tags: readonly ActivityIdeaTag[];
};

export const ACTIVITY_IDEA_FILTERS: readonly { tag: ActivityIdeaTag; label: string }[] = [
  { tag: "quick", label: "30 dk ve altı" },
  { tag: "home", label: "Evde" },
  { tag: "low-budget", label: "Düşük bütçe" },
  { tag: "distance", label: "Uzaktan" },
];

// Bu uygulama için yazılmış yerel öneriler. Süre ve bütçe yalnız planlama tahminidir.
export const ACTIVITY_IDEAS: readonly ActivityIdea[] = [
  { id: "iki-fincan", title: "İki fincanlık tadım yapalım", minutes: 20, tags: ["quick", "home", "low-budget"], description: "Evdeki iki çay ya da kahveyi küçük fincanlarda hazırlayalım. Birbirimize söylemeden kokusunu ve tadını üç kelimeyle tarif edip notlarımızı karşılaştıralım." },
  { id: "renk-yuruyusu", title: "Bir rengin peşinden yürüyelim", minutes: 25, tags: ["quick", "low-budget"], description: "Bir renk seçip kısa yürüyüşümüzde o renkten beş ayrıntı bulalım. Eve dönünce en beklenmedik keşfimizi tek bir fotoğrafta saklayalım." },
  { id: "dolap-tabagi", title: "Dolaptan sürpriz bir tabak çıkaralım", minutes: 30, tags: ["quick", "home", "low-budget"], description: "Evde bulunan üç malzemeyi birlikte seçelim. Yeni alışveriş yapmadan ikimize küçük bir atıştırmalık hazırlayıp yemeğimize bir isim bulalım." },
  { id: "fotografa-baslik", title: "Eski bir fotoğrafa yeni başlık bulalım", minutes: 20, tags: ["quick", "home", "low-budget"], description: "İkimizin de sevdiği bir fotoğrafı açalım. Her birimiz o günün görünmeyen bir ayrıntısını yazalım; iki cümleyi birleştirip fotoğrafın yeni açıklaması yapalım." },
  { id: "ters-portre", title: "Birbirimizi bakmadan çizelim", minutes: 15, tags: ["quick", "home", "low-budget"], description: "Kâğıda bakmadan, kalemi kaldırmadan iki dakikada birbirimizin portresini çizelim. Sonra çizimlerimize ciddi bir sergi eseri gibi isim verelim." },
  { id: "kucuk-piknik", title: "Yakınımızda küçük bir piknik kuralım", minutes: 60, tags: ["low-budget"], description: "Evden su ve basit bir yiyecek alıp yakın, güvenli bir açık alan seçelim. Telefonsuz on dakika oturup çevremizde duyduğumuz sesleri sırayla sayalım." },
  { id: "iki-durak", title: "İki duraklık keşif rotası çizelim", minutes: 90, tags: ["low-budget"], description: "Yakınımızda daha önce durup bakmadığımız iki nokta seçelim. Her durakta birbirimiz için küçük bir ayrıntı bulup rotamızın adını birlikte koyalım." },
  { id: "gun-batimi", title: "Akşam ışığını birlikte yakalayalım", minutes: 25, tags: ["quick", "low-budget"], description: "Hava uygunsa kısa bir yürüyüşe çıkalım. Aynı manzarayı iki farklı açıdan çekip hangisinin günün ruhunu daha iyi anlattığını konuşalım." },
  { id: "kahvalti-menusu", title: "Ev kahvaltımıza bir menü yazalım", minutes: 60, tags: ["home", "low-budget"], description: "Alıştığımız kahvaltıyı evdeki malzemelerle hazırlayalım. Tabaklara eğlenceli isimler verip küçük bir kâğıda ikimizin özel menüsünü yazalım." },
  { id: "alternatif-son", title: "Bir hikâyeye iki farklı son yazalım", minutes: 30, tags: ["quick", "home", "low-budget"], description: "İkimizin bildiği bir film ya da kısa hikâyeyi seçelim. Her birimiz farklı bir son anlatalım; sevdiğimiz parçaları birleştirip üçüncü bir son üretelim." },
  { id: "kendi-oyunumuz", title: "Evdeki eşyalarla mini oyun tasarlayalım", minutes: 45, tags: ["home", "low-budget"], description: "Birkaç güvenli ev eşyası ve kâğıtla üç kurallı bir masa oyunu uyduralım. İlk turdan sonra bir kuralı birlikte değiştirip yeniden deneyelim." },
  { id: "sokak-isimleri", title: "Mahallemizin küçük sözlüğünü çıkaralım", minutes: 75, tags: ["low-budget"], description: "Kısa bir rota boyunca dikkat çeken üç sokak ya da dükkân adını not alalım. Dönüşte bu adların bize çağrıştırdığı şeylerden küçük bir mahalle sözlüğü yapalım." },
  { id: "ev-sesleri", title: "Evimizin seslerinden ritim yapalım", minutes: 40, tags: ["home", "low-budget"], description: "Masa, su bardağı ve ellerimizle zararsız üç ses seçelim. Sırayla eklediğimiz ritimlerden yirmi saniyelik ortak bir parça çıkaralım." },
  { id: "baharat-kokusu", title: "Kokulardan küçük bir tahmin oyunu kuralım", minutes: 20, tags: ["quick", "home", "low-budget"], description: "Evde bulunan, ikimizin de kullanabildiği üç baharatı ayrı kaplara koyalım. Tatmadan, yalnız kokularıyla tahmin edelim ve her kokunun hatırlattığı bir yeri anlatalım." },
  { id: "ani-kutusu", title: "Bir anı kutusuna ilk parçayı koyalım", minutes: 30, tags: ["quick", "home", "low-budget"], description: "Boş bir kutuyu seçip birlikte yaşadığımız bir güne ait küçük bir kâğıt ya da nesne koyalım. Neden sakladığımızı iki cümleyle yazıp yanına ekleyelim." },
  { id: "pencere-bahcesi", title: "Pencere önüne küçük bir yeşil köşe yapalım", minutes: 45, tags: ["home", "low-budget"], description: "Evdeki bir bitkinin bakımını birlikte yapalım ya da uygun bir kabı gelecek bir fide için hazırlayalım. Bakım sıramızı ve köşemizin adını not edelim." },
  { id: "gelecege-kart", title: "Gelecekteki bir günümüze kart yazalım", minutes: 25, tags: ["quick", "home", "low-budget"], description: "Her birimiz gelecekte birlikte geçirmeyi istediğimiz sıradan bir günü bir kartta anlatalım. Kartları okuyup o gün için bugün yapabileceğimiz küçük bir hazırlık seçelim." },
  { id: "uzak-sarki", title: "Aynı şarkıya farklı yerlerde eşlik edelim", minutes: 15, tags: ["quick", "distance", "low-budget"], description: "Bir şarkıyı aynı anda dinleyelim. Bittikten sonra en çok aklımızda kalan tek satırı alıntılamadan, kendi kelimelerimizle birbirimize anlatalım." },
  { id: "uzak-gokyuzu", title: "Bulunduğumuz yerin gökyüzünü paylaşalım", minutes: 15, tags: ["quick", "distance", "low-budget"], description: "Güvenli bir yerden gökyüzüne bakalım ve aynı saatte birer fotoğraf çekelim. Renkleri, havayı ve o an yanımızda olsaydık ne yapacağımızı konuşalım." },
  { id: "uzak-tarif", title: "Uzaktan aynı kolay tarifi pişirelim", minutes: 60, tags: ["home", "distance", "low-budget"], description: "İkimizin mutfağında bulunan malzemelerle yapılabilen basit bir tarif seçelim. Görüşme sırasında ayrı ayrı hazırlayıp tabaklarımızdaki farklara birlikte bakalım." },
  { id: "sesli-rota", title: "Birbirimize sesli bir mini rota anlatalım", minutes: 20, tags: ["quick", "distance", "low-budget"], description: "Sık geçtiğimiz güvenli bir yolu birkaç cümleyle tarif edelim; özel adres paylaşmadan en sevdiğimiz ayrıntıyı anlatalım. Diğerimiz bu rotanın hayalindeki resmini tarif etsin." },
  { id: "uzak-detay", title: "Günümüzden üç küçük ayrıntı bulalım", minutes: 25, tags: ["quick", "distance", "low-budget"], description: "Gün içinde gördüğümüz bir doku, bir renk ve küçük bir nesneyi seçelim. Akşam birbirimize gösterip hangisinin neden dikkatimizi çektiğini anlatalım." },
  { id: "uzak-kose", title: "Uzaktan birbirimize bir köşe tasarlayalım", minutes: 45, tags: ["home", "distance", "low-budget"], description: "Evde değiştirmek istediğimiz küçük bir köşeyi anlatalım. Birbirimiz için mevcut eşyalarla iki düzen önerisi çizip uygulamak istediğimiz birini seçelim." },
  { id: "meyve-tabagi", title: "Bir meyve tabağını birlikte süsleyelim", minutes: 20, tags: ["quick", "home", "low-budget"], description: "Evde bulunan meyveleri küçük bir tabağa yerleştirelim. Her birimiz tabağın yarısını hazırlayalım; bitince şekline bakıp ortak bir isim verelim." },
  { id: "kitap-kosesi", title: "Evde birlikte okuyacağımız bir köşe kuralım", minutes: 40, tags: ["home", "low-budget"], description: "Mevcut minder ve ışıklarla rahat bir köşe hazırlayalım. Her birimiz sevdiği bir kitabı seçsin; sessiz okumadan sonra aklımızda kalan fikri kendi cümlelerimizle paylaşalım." },
  { id: "ilk-rota", title: "Eski bir rotamızı yeni gözle yürüyelim", minutes: 75, tags: ["low-budget"], description: "Birlikte daha önce yürüdüğümüz bir yolu seçelim. Bu kez eskiden fark etmediğimiz üç ayrıntıyı arayıp yolun sonunda yeni bir anı fotoğrafı çekelim." },
];

export function filterActivityIdeas(tags: readonly ActivityIdeaTag[]): readonly ActivityIdea[] {
  return ACTIVITY_IDEAS.filter((idea) => tags.every((tag) => idea.tags.includes(tag)));
}

export function ideaToBucketDraft(idea: ActivityIdea): BucketItemCreate {
  return { title: idea.title, type: "activity", description: idea.description,
    target_date: null, latitude: null, longitude: null };
}
