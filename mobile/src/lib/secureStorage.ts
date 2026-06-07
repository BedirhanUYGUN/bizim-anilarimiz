import AsyncStorage from "@react-native-async-storage/async-storage";
import * as aesjs from "aes-js";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import { captureException } from "./observability";

const SECURE_STORAGE_AREA = "secureStorage";

/**
 * Secure storage adapter for Supabase Auth — hibrit şifreleme mimarisi.
 *
 * ### Mimari (native — iOS / Android)
 *
 * Supabase oturum JSON'u artık doğrudan SecureStore'a yazılmıyor.
 * Android'in 2 KB SecureStore limiti aşılıyor çünkü oturum JSON'u
 * (access_token + refresh_token + metadata) bu sınırın üzerinde.
 *
 * Bunun yerine Supabase'in resmi "LargeSecureStore" tarifi uygulanır:
 *   - Her setItem için rastgele 256-bit (32 byte) AES anahtarı üretilir.
 *   - Değer AES-CTR ile şifrelenir; şifreli metin AsyncStorage'a yazılır.
 *   - Yalnızca AES anahtarı (hex, ~64 karakter) SecureStore'a kaydedilir.
 *   - SecureStore'da saklanan anahtar adı: `<key>` (aynı key adı kullanılır).
 *   - AsyncStorage'daki şifreli metin adı: `<key>.enc`
 *
 * Böylece SecureStore 2 KB limitini hiçbir zaman aşmaz.
 *
 * ### Depolama düzeni
 *
 * | Konum        | Anahtar adı | İçerik                    |
 * |-------------|-------------|---------------------------|
 * | SecureStore | `<key>`     | hex AES-256 anahtarı       |
 * | AsyncStorage| `<key>.enc` | hex şifreli metin (AES-CTR)|
 *
 * ### Migration zinciri (mevcut kullanıcılar logout olmaz)
 *
 * getItem sırasında yeni format bulunamazsa sırasıyla şunlar denenir:
 *   1. SecureStore'daki düz metin (mevcut format — sığan cihazlarda var)
 *   2. AsyncStorage'daki düz metin (önceki migration kaynağı)
 *
 * Eski değer bulunursa yeni hibrit formata migrate edilir, eski kopya silinir.
 *
 * ### Web
 *   SecureStore web'de desteklenmez; düz AsyncStorage kullanılmaya devam eder.
 *
 * ### Hata semantiği
 *   - getItem hatası → captureException + null döndür (re-login, fallback yok)
 *   - setItem hatası → captureException + hata fırlatılır
 *   - removeItem hatası → captureException + görmezden gel (best-effort)
 */

// AsyncStorage'daki şifreli metin için sonek
const ENC_SUFFIX = ".enc";

/** AsyncStorage'daki şifreli metnin anahtar adını üretir */
function encKey(key: string): string {
  return `${key}${ENC_SUFFIX}`;
}

/**
 * Rastgele 32-byte (256-bit) AES anahtarı üretir.
 * Math.random tabanlı değil — global.crypto.getRandomValues kullanılır.
 *
 * NOT: global.crypto.getRandomValues native Hermes'te yerleşik DEĞİLDİR.
 * supabase.ts'in en üstündeki `import "react-native-get-random-values"` satırı
 * bu API'yi enjekte eder; sıralaması değiştirilmemelidir.
 */
function generateAesKey(): Uint8Array {
  const key = new Uint8Array(32);
  if (typeof global.crypto?.getRandomValues === "function") {
    global.crypto.getRandomValues(key);
  } else {
    // Güvenli RNG yoksa hata fırlat — sessiz geri düşme güvenlik açığı yaratır
    throw new Error("Crypto API kullanılamıyor: güvenli rastgele sayı üretilemiyor.");
  }
  return key;
}

/** Değeri AES-CTR ile şifreler; hex string döndürür */
function encryptValue(plaintext: string, aesKey: Uint8Array): string {
  const textBytes = aesjs.utils.utf8.toBytes(plaintext);
  const ctr = new aesjs.ModeOfOperation.ctr(aesKey, new aesjs.Counter(1));
  const encryptedBytes = ctr.encrypt(textBytes);
  return aesjs.utils.hex.fromBytes(encryptedBytes);
}

/** Hex şifreli metni AES-CTR ile çözer; string döndürür */
function decryptValue(encryptedHex: string, aesKey: Uint8Array): string {
  const encryptedBytes = aesjs.utils.hex.toBytes(encryptedHex);
  const ctr = new aesjs.ModeOfOperation.ctr(aesKey, new aesjs.Counter(1));
  const decryptedBytes = ctr.decrypt(encryptedBytes);
  return aesjs.utils.utf8.fromBytes(decryptedBytes);
}

export const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    if (Platform.OS === "web") {
      return AsyncStorage.getItem(key);
    }

    try {
      const aesKeyHex = await SecureStore.getItemAsync(key);
      const encryptedHex = await AsyncStorage.getItem(encKey(key));

      // --- Yeni hibrit format mevcut ---
      if (aesKeyHex !== null && encryptedHex !== null) {
        try {
          const aesKey = aesjs.utils.hex.toBytes(aesKeyHex);
          return decryptValue(encryptedHex, aesKey);
        } catch (decryptErr) {
          // Şifre çözme hatası: bozuk veri — iki yarıyı da temizle ve null döndür
          captureException(decryptErr, { area: SECURE_STORAGE_AREA, op: "getItem:decrypt", key });
          await Promise.allSettled([
            SecureStore.deleteItemAsync(key),
            AsyncStorage.removeItem(encKey(key)),
          ]);
          return null;
        }
      }

      // --- SecureStore'da değer var ama .enc yok: v1 migration veya yetim anahtar ---
      if (aesKeyHex !== null && encryptedHex === null) {
        // Sınıflandırma: tam olarak 64 hex karakter → hibrit formatta yazılmış AES anahtarı
        // (yetim kalmış, .enc kısmı kaybolmuş). Aksi hâlde → v1 düz metin (oturum JSON'u).
        //
        // Artık belirsizlik notu: tam 64 hex karakter olan bir Supabase oturum değeri teorik
        // olarak yanlış sınıflandırılabilir — pratikte imkânsızdır (oturum JSON'u çok daha uzun).
        const isOrphanedAesKey = /^[0-9a-f]{64}$/i.test(aesKeyHex);
        if (isOrphanedAesKey) {
          // Gerçek yetim anahtar — karşı taraf kaybolmuş, temizle
          captureException(new Error("Yetim AES anahtarı: şifreli metin yok"), {
            area: SECURE_STORAGE_AREA,
            op: "getItem:orphan-key",
            key,
          });
          await SecureStore.deleteItemAsync(key).catch(() => undefined);
          // Migration adımlarına düş — aşağıda v0 AsyncStorage kontrol edilecek
        } else {
          // v1 düz metin (oturum JSON'u) — hibrit formata migrate et
          const plainValue = aesKeyHex;
          try {
            await this.setItem(key, plainValue);
            // setItem, SecureStore[key]'i AES anahtarıyla üzerine yazar; eski düz metin gider
          } catch (migrateErr) {
            // Persist başarısız — bu oturum için düz metni döndür, sonraki token yenileme
            // sırasında supabase auth-js setItem'ı yeniden çağırır (self-healing).
            captureException(migrateErr, { area: SECURE_STORAGE_AREA, op: "getItem:migrate-persist", key });
          }
          return plainValue;
        }
      }

      if (aesKeyHex === null && encryptedHex !== null) {
        // AsyncStorage'da şifreli metin var ama SecureStore'da anahtar yok (yetim şifreli metin)
        captureException(new Error("Yetim şifreli metin: AES anahtarı yok"), {
          area: SECURE_STORAGE_AREA,
          op: "getItem:orphan-enc",
          key,
        });
        await AsyncStorage.removeItem(encKey(key)).catch(() => undefined);
      }

      // --- Migration 2: AsyncStorage'daki eski düz metin (v0 format) ---
      const legacyAsync = await AsyncStorage.getItem(key);
      if (legacyAsync !== null) {
        try {
          await this.setItem(key, legacyAsync);
          // Persist başarılıysa eski düz metin kaydını sil
          await AsyncStorage.removeItem(key);
        } catch (migrateErr) {
          // Persist başarısız — bu oturum için düz metni döndür; eski kopya diskte korunur,
          // sonraki token yenileme sırasında supabase auth-js setItem'ı yeniden dener.
          captureException(migrateErr, { area: SECURE_STORAGE_AREA, op: "getItem:migrate-persist", key });
        }
        return legacyAsync;
      }

      return null;
    } catch (err) {
      captureException(err, { area: SECURE_STORAGE_AREA, op: "getItem", key });
      // KRİTİK: AsyncStorage'a fallback YOK — null döndür, Supabase yeniden login akışına düşsün
      return null;
    }
  },

  async setItem(key: string, value: string): Promise<void> {
    if (Platform.OS === "web") {
      await AsyncStorage.setItem(key, value);
      return;
    }

    try {
      const aesKey = generateAesKey();
      const aesKeyHex = aesjs.utils.hex.fromBytes(aesKey);
      const encryptedHex = encryptValue(value, aesKey);

      // Yazma sırası: önce SecureStore'a AES anahtarı, sonra AsyncStorage'a şifreli metin.
      // SecureStore atarsa hiçbir şey yazılmaz (baskın hata modu — güvenli, eski değer korunur);
      // AsyncStorage atarsa önceki değer kurtarılamaz, sonraki okuma temiz başlar.
      // Inner-catch, başarılı SecureStore yazısını geri alarak yetim 64-hex anahtarı önler.
      await SecureStore.setItemAsync(key, aesKeyHex);
      try {
        await AsyncStorage.setItem(encKey(key), encryptedHex);
      } catch (encWriteErr) {
        // AsyncStorage yazımı başarısız — yeni oluşturulan SecureStore anahtarını temizle
        // (yetim bırakmamak için). Cleanup hatası orijinal hatanın önüne geçmemeli.
        await SecureStore.deleteItemAsync(key).catch(() => undefined);
        throw encWriteErr;
      }
    } catch (err) {
      captureException(err, { area: SECURE_STORAGE_AREA, op: "setItem", key });
      // KRİTİK: AsyncStorage'a sessiz fallback YOK — hatayı yukarı fırlat
      throw err;
    }
  },

  async removeItem(key: string): Promise<void> {
    if (Platform.OS === "web") {
      await AsyncStorage.removeItem(key);
      return;
    }

    try {
      await SecureStore.deleteItemAsync(key);
    } catch (err) {
      captureException(err, { area: SECURE_STORAGE_AREA, op: "removeItem:securestore", key });
      // best-effort — devam et
    }

    // Şifreli metin yarısını da temizle
    await AsyncStorage.removeItem(encKey(key)).catch((err: unknown) => {
      captureException(err, { area: SECURE_STORAGE_AREA, op: "removeItem:asyncstorage-enc", key });
    });

    // Olası eski legacy düz metin değerlerini de temizle (v0 ve v1 migration kalıntısı)
    await AsyncStorage.removeItem(key).catch((err: unknown) => {
      captureException(err, { area: SECURE_STORAGE_AREA, op: "removeItem:asyncstorage-legacy", key });
    });
  },
};
