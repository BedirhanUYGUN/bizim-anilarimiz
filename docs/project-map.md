# Proje haritası

Güncel mimari: [ADR-003](adr/ADR-003-self-hosted-stack.md). Supabase ve Render çalışma bağımlılığı değildir; eski migration'lar tarihçedir.

```text
Mobile (Expo 54 / React Native 0.81) ve hesap web sayfaları
  → HTTPS / kendi JWT oturumumuz
FastAPI BFF (VPS, Docker)
  → DatabaseStore → psycopg → PostgreSQL 17
  → imzalı disk deposu
  → Resend / Expo Push (ilgili işlem etkinse)
Scheduler container → /internal/*
Cloudflare Pages → web/ statik sayfaları
```

| Alan | Kaynak |
|---|---|
| API, auth, yetki ve domain işlemleri | `backend/app/` |
| Güncel PostgreSQL şeması | `backend/db/migrations/` |
| Mobil ekranlar | `mobile/app/(auth)/`, `mobile/app/(protected)/` |
| Client, tipler, oturum ve kapsam | `mobile/src/api/`, `mobile/src/types/`, `mobile/src/context/`, `mobile/src/lib/` |
| Android geri sayım widget'ı | `mobile/modules/darling-countdown-widget/` |
| Davet ve hesap web sayfaları | `web/` |
| VPS, compose ve kenar proxy | `deploy/`, `docker-compose.yml` |
| Dondurulmuş Supabase şeması | `supabase/`; yeni şema burada geliştirilmez |

## Ana akışlar

1. Kayıt/giriş `/auth/register` ve `/auth/login` ile API'ye gider; kendi access/refresh token'larımız cihazda korunur. E-posta doğrulaması sunucu politikasına bağlıdır.
2. Anılar backend'in kullanıcı/aktif çift kapsamı içinde okunur/yazılır. Solo anılar desteklenir; başka kullanıcının solo içeriği ortak üyelikten dolayı açılmaz.
3. Davet HTTPS fragmentinde taşınır, giriş/kayıt sonrası niyet korunur; sunucu açık kabulde alıcıyı ve süreyi doğrular.
4. Medya imzalı upload/download yollarıyla VPS deposuna gider. Video GET byte-range ile oynatılabilir.
5. Dashboard, hedefler, özel günler ve kapsüller mevcut API/domain/store zincirini kullanır. Yerel fikirler mevcut hedef formunu doldurur.
6. Widget açık tercih sonrası kısa ömürlü, kişisel içerik taşımayan yerel snapshot kullanır; arka planda ağ isteği yapmaz.

## Paylaşılan kritik kaynaklar

| Kaynak | Etki |
|---|---|
| `backend/app/services/store.py` | StoreProtocol ve InMemoryStore |
| `backend/app/services/db_store.py` | PostgreSQL üretim deposu ve kapsam kontrolleri |
| `backend/app/services/db.py` | Bağlantı havuzu, SQL taşıyıcı |
| `backend/app/services/storage.py` | Disk deposu, imzalı bilet |
| `backend/app/api/deps.py`, `backend/app/core/security.py` | Ortak DI ve kimlik doğrulama |
| `mobile/src/api/client.ts`, `mobile/src/types/api.ts` | İstemci sözleşmesi |
| `mobile/src/context/AuthContext.tsx` | Oturum ve hesap değişimi |
| `mobile/src/lib/relationshipCache.ts` | Çift kapsamı/özel önbellek sınırı |

Nereye bakmalı: [modüller](module-map.md), [mimari](architecture.md), [API sözleşmesi](api-surface.md), [etki kontrolü](change-impact-checklist.md), [kalan işler](future-phases.md).
