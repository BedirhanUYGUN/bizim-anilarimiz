import { router } from "expo-router";

/**
 * M-018: Güvenli geri navigasyon.
 *
 * Deep link veya bildirim üzerinden direkt açılan ekranlarda navigation
 * yığını boş olabilir. Bu durumda `router.back()` çağrısı sessizce
 * başarısız olur ve kullanıcı ekranda sıkışır. `router.canGoBack()`
 * kontrolü ile yığın boşsa verilen fallback rotasına yönlendir.
 *
 * Kullanım:
 *   safeBack();                                    // fallback feed
 *   safeBack("/(protected)/(tabs)/dashboard");     // özel fallback
 */
export function safeBack(fallback: string = "/(protected)/(tabs)/feed"): void {
  if (router.canGoBack()) {
    router.back();
  } else {
    // Expo Router'ın replace tip imzası string literal bekler; runtime'da
    // gelen değişken için tip daraltması gerekmez.
    router.replace(fallback as never);
  }
}
