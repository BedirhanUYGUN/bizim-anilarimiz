import { useEffect, useState } from "react";
import * as Location from "expo-location";
import AsyncStorage from "@react-native-async-storage/async-storage";

// Modül-içi in-memory cache (oturum boyunca yaşar) — birden fazla mount'ta
// aynı render döngüsünde ağ çağrısını önler.
const memoryCache = new Map<string, string>();

// AsyncStorage prefix — tüm geocode cache girişleri bu namespace altında toplanır.
const STORAGE_PREFIX = "geo:";

// Anahtarda 3 ondalık kullanırız (~111 m hassasiyet) — şehir/ilçe seviyesinde
// format için fazlasıyla yeterli, gereksiz cache miss'leri önlenir.
function cacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(3)},${lng.toFixed(3)}`;
}

function storageKey(key: string): string {
  return `${STORAGE_PREFIX}${key}`;
}

function formatAddress(addr: Location.LocationGeocodedAddress): string {
  // Tercih: ilçe + şehir → şehir + ülke → name + ülke → "Konum"
  const district = addr.district?.trim();
  const city = addr.city?.trim() || addr.subregion?.trim();
  const country = addr.country?.trim();
  const name = addr.name?.trim();

  if (district && city) return `${district}, ${city}`;
  if (city && country) return `${city}, ${country}`;
  if (city) return city;
  if (name && country) return `${name}, ${country}`;
  if (name) return name;
  if (country) return country;
  return "Konum";
}

type GeocodeState = {
  address: string | null;
  loading: boolean;
  error: boolean;
};

/**
 * Bir koordinat çiftini insan-okunur adres metnine çevirir.
 *
 * Cache katmanları (en hızlıdan en yavaşa):
 *  1. In-memory Map — aynı session, sıfır maliyet
 *  2. AsyncStorage — uygulama yeniden başlatıldığında bile hayatta kalır
 *  3. expo-location reverseGeocodeAsync — ağ/native çağrısı
 *
 * `lat`/`lng` null/undefined ise sessizce devre dışı kalır.
 */
export function useReverseGeocode(
  lat: number | null | undefined,
  lng: number | null | undefined,
): GeocodeState {
  const ready = typeof lat === "number" && typeof lng === "number";
  const key = ready ? cacheKey(lat, lng) : null;
  const memHit = key ? memoryCache.get(key) ?? null : null;

  const [state, setState] = useState<GeocodeState>({
    address: memHit,
    loading: ready && memHit === null,
    error: false,
  });

  useEffect(() => {
    if (!ready || !key) {
      setState({ address: null, loading: false, error: false });
      return;
    }

    // 1. In-memory hit
    const memHitInEffect = memoryCache.get(key);
    if (memHitInEffect) {
      setState({ address: memHitInEffect, loading: false, error: false });
      return;
    }

    let cancelled = false;
    setState({ address: null, loading: true, error: false });

    async function resolve() {
      // 2. AsyncStorage hit
      try {
        const stored = await AsyncStorage.getItem(storageKey(key!));
        if (stored) {
          memoryCache.set(key!, stored);
          if (!cancelled) {
            setState({ address: stored, loading: false, error: false });
          }
          return;
        }
      } catch {
        // AsyncStorage hatası fatal değil; geocode çağrısına devam et.
      }

      // 3. Native geocode
      try {
        const results = await Location.reverseGeocodeAsync({
          latitude: lat!,
          longitude: lng!,
        });
        if (cancelled) return;
        const first = results?.[0];
        if (!first) {
          setState({ address: null, loading: false, error: true });
          return;
        }
        const formatted = formatAddress(first);
        memoryCache.set(key!, formatted);
        // AsyncStorage'a arka planda yaz — UI'ı bloklamaz.
        AsyncStorage.setItem(storageKey(key!), formatted).catch(() => {});
        setState({ address: formatted, loading: false, error: false });
      } catch {
        if (!cancelled) {
          setState({ address: null, loading: false, error: true });
        }
      }
    }

    resolve();

    return () => {
      cancelled = true;
    };
  }, [ready, key, lat, lng]);

  return state;
}
