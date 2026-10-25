# Modül haritası

Güncel veri yolu `Mobile → FastAPI → DatabaseStore → PostgreSQL` şeklindedir. `InMemoryStore` aynı protokolün test/geliştirme uygulamasıdır. Supabase şeması tarihçedir.

| Modül | Başlıca kaynaklar | Bağımlılık / dikkat alanı |
|---|---|---|
| Auth | `backend/app/api/routes/auth.py`, `backend/app/services/auth.py`, `backend/app/core/security.py`, `mobile/src/context/AuthContext.tsx`, `mobile/src/lib/session.ts` | Kendi JWT/refresh oturumu, bcrypt; tüm korumalı işlemleri etkiler. E-posta için Resend. Dev fallback üretimde yasaktır. |
| Eşleşme | `backend/app/api/routes/couple.py`, `mobile/app/(protected)/pairing.tsx`, `mobile/src/lib/invitationLinks.ts`, `mobile/src/lib/pendingInvitation.ts`, `web/invite.html` | Alıcı/süre kontrolü sunucuda; kabul açık kullanıcı eylemiyle. Hesap/çift değişimi önbellek ve taslak kapsamını kapatır. |
| Anılar | `backend/app/api/routes/memories.py`, `backend/app/services/memory_operations.py`, `mobile/app/(protected)/create-memory.tsx`, `mobile/app/(protected)/memory-detail.tsx`, `mobile/app/(protected)/(tabs)/feed.tsx` | Kullanıcı/çift kapsamı; işlem kimliğiyle create/append tekrarları; SQL filtre/sayfalama; taslak journal'ı ve medya kurtarma. |
| Harita | `mobile/app/(protected)/(tabs)/map.tsx`, `mobile/src/components/LocationPicker.tsx` | react-native-maps/platform harita servisi, açık konum izni; harita çizimi GPS'i beklemez. API en fazla 500 nokta döndürür. |
| Hedefler / etkileşim | `backend/app/api/routes/engagement.py`, `mobile/app/(protected)/(tabs)/bucket.tsx`, `mobile/app/(protected)/(tabs)/dashboard.tsx`, `mobile/app/(protected)/special-dates.tsx`, `mobile/app/(protected)/capsules.tsx` | Dashboard birden fazla özelliği özetler. Yerel fikirler yalnız hedef formunu doldurur. Kapsül payload alan adı uçtan uca şifreleme garantisi değildir. |
| Profil / bildirim | `backend/app/api/routes/profile.py`, `backend/app/services/notifications.py`, `backend/app/services/push.py`, `mobile/app/(protected)/profile.tsx`, `mobile/src/lib/notifications.ts` | Profil/kategori tercihleri, cihaz token'ları, Expo Push. Başlangıç OS izni istemez; gerçek teslimat build/sağlayıcı/cihaz testine bağlıdır. |
| Android widget | `mobile/src/lib/countdownWidget.ts`, `mobile/src/lib/countdownWidgetNative.ts`, `mobile/modules/darling-countdown-widget/` | Varsayılan kapalı; yerel en fazla 24 saatlik snapshot, çıkışta temizlik. Native build gerekir. |
| Veri / dosyalar | `backend/app/services/db.py`, `backend/app/services/db_store.py`, `backend/app/services/storage.py`, `backend/db/migrations/` | PostgreSQL 17 ve VPS disk volume'leri; yalnız backend erişir. Yetki filtreleri store'dadır; uygulanmış migration düzenlenmez. |
| Scheduler / işletim | `backend/scripts/scheduler.py`, `backend/app/api/routes/internal.py`, `deploy/vps/`, `.github/workflows/ci.yml` | Ayrı scheduler, iç uç token'ı, main CI dağıtımı, DB/medya yedekleme. Caddy Ornek Uygulama ile paylaşılır. |
| Web | `web/README.md`, `web/js/api-config.js`, `web/js/invitation-links.mjs` | Cloudflare Pages; kendi API'mize hesap işlemleri, HTTPS davet sayfası ve custom scheme. Doğrulanmış App/Universal Links henüz yoktur. |

## Değişiklik zinciri

```text
Pydantic schema → route → StoreProtocol → InMemoryStore → DatabaseStore
  → mobile/src/types/api.ts → mobile/src/api/client.ts → ekranlar → testler
```

Yeni tablo veya sorguda sahiplik/çift kapsamı açıkça filtrelenmelidir. Üretimde Supabase RLS'ine güvenilmez. Zamanlanmış işlerde store → internal route → scheduler → test zinciri korunur.

[Ayrıntılı akışlar](flow-reliability.md), [mimari](architecture.md), [ADR-003](adr/ADR-003-self-hosted-stack.md).
