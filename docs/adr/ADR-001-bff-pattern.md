# ADR-001: BFF (Backend For Frontend) Pattern

## Durum
Kabul edildi

## Baglam

Mobil uygulama Supabase tabanli bir veritabani kullaniyor. Iki temel yaklasim mevcuttu:

1. Mobil istemci dogrudan Supabase PostgREST API'sini cagirsin
2. Arada bir backend (BFF) katmani olsun, mobil sadece bu katmanla konussun

Degerlendirme sirasinda su faktörler onem kazandi:
- Is mantigi (pairing validation, bucket completion rules, capsule unlock logic) saf SQL/RLS ile ifade etmek karmasik
- Mobil istemcide is mantigi bulundurmak guncelleme ve tutarlilik riski yaratir
- Ileride push notification, medya isleme gibi server-side islemler gerekecek
- RLS tek basina yeterli guvenligi saglamiyor — bazi kurallar cross-table validation gerektiriyor

## Karar

Backend katmani bir BFF olarak konumlandirildi:
- Mobil istemci YALNIZCA backend'e HTTP istegi gonderir
- Backend, Supabase PostgREST, Auth ve Storage API'larini httpx ile cagirir
- Is mantigi backend'de, veri izolasyonu hem RLS hem backend'de enforce edilir
- InMemoryStore ile development/test fallback'i saglanir

## Sonuclar

**Olumlu:**
- Is mantigi tek yerde (backend), mobil sadece UI
- Server-side islemler (push, cron, medya) icin hazir altyapi
- Test edilebilirlik: InMemoryStore ile hizli unit test
- Supabase API degisikliklerinden mobil izole

**Olumsuz:**
- Ek latency (mobile → backend → supabase vs mobile → supabase)
- Backend deployment ve bakimi gerekli
- StoreProtocol zinciri: her endpoint degisikliginde 7+ dosya guncellenmeli

## Alternatifler

### Dogrudan Supabase Erisimi
Mobil istemci Supabase JS client ile dogrudan PostgREST API'sini kullanir. RLS ile guvenligi saglar.
- **Reddedilme nedeni:** Karmasik is mantigi (pairing, capsule unlock, bucket completion) icin cok fazla stored procedure veya client-side logic gerekir. Push ve medya isleme icin yine bir backend gerekir.

### Edge Functions
Supabase Edge Functions ile server-side is mantigi.
- **Reddedilme nedeni:** Sinirli debugging, cold start, vendor lock-in. FastAPI ile daha tanidik ve esnek gelistirme ortami tercih edildi.
