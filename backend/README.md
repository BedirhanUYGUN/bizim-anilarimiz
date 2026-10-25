# Bizim Anılarımız API

FastAPI BFF; mobil ve web istemcileri kendi API'mizle çalışır.

- Üretim deposu `app/services/db_store.py` içindeki `DatabaseStore`; PostgreSQL 17'ye `psycopg` ile bağlanır. `InMemoryStore` yalnız geliştirme/test içindir.
- Kimlik doğrulama kendi JWT ve dönen refresh token akışımızdır. `X-User-Id` yalnız açık geliştirme fallback'inde kabul edilir; üretimde kapalıdır.
- Güncel şema `db/migrations/` altındadır; `scripts/migrate.py` uygulanmış dosyaların checksum'ını korur. Eski `../supabase/migrations/` uygulanmaz.
- Dosyalar VPS disk deposundadır; backend süreli, işlem/yol kapsamlı imzalı bilet üretir. Yetki kontrolleri store katmanında uygulanır.
- Zamanlanmış işler `scripts/scheduler.py` ile `/internal/*` uçlarına gider; pg_cron kullanılmaz.

[Kurulum/test](../README.md), [VPS işletimi](../docs/runbooks/self-host-vps.md), [ADR-003](../docs/adr/ADR-003-self-hosted-stack.md).
