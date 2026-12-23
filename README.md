<p align="center"><img src="docs/assets/logo.png" alt="Bizim Anılarımız logo" width="160" /></p>
<h1 align="center">Bizim Anılarımız</h1>
<p align="center">A private memory journal for couples: a React Native app and a self-hosted FastAPI + PostgreSQL backend.</p>
<p align="center"><strong>English</strong> | <a href="README.tr.md">Türkçe</a></p>

<p align="center">
  <img src="docs/assets/timeline.jpg" alt="Memory timeline with search and media filters" width="23%" />
  <img src="docs/assets/goals.jpg" alt="Shared goals list" width="23%" />
  <img src="docs/assets/dashboard.jpg" alt="Dashboard with relationship counter and special dates" width="23%" />
  <img src="docs/assets/capsules.jpg" alt="Locked time capsules" width="23%" />
</p>
<p align="center"><sub>Timeline, goals, dashboard and time capsules. Captured from a web preview with made-up accounts and images. The interface is in Turkish.</sub></p>

The name means "Our Memories". Two people pair their accounts and share one timeline. The mobile app talks only to its own API; accounts, files and scheduled jobs run on the same self-hosted stack.

## What it does

- **Timeline:** photos, videos and notes with comments, text search and media filters.
- **Map:** memories that have a location, shown on a map.
- **Goals:** a shared bucket list, with built-in activity ideas to start from.
- **Time capsules:** messages that stay locked until a chosen date. Until then the partner does not even receive the title.
- **Dashboard:** relationship counter, countdowns to special dates and a "thinking of you" nudge.
- **Pairing:** invite by code or link. You can add memories before pairing, and an archived connection reopens only when the former partner accepts, as long as their account still exists.

## Architecture

```mermaid
flowchart LR
    App["Mobile app<br/>Expo / React Native"] -->|"HTTPS, JWT"| API["FastAPI backend"]
    Web["Static web pages<br/>password reset, email verification"] --> API
    Scheduler["Scheduler container"] -->|"internal token"| API
    API --> DB[("PostgreSQL 17")]
    API --> Files[("Media on disk")]
    API -.->|optional| Ext["Resend email<br/>Expo Push"]
```

Only the backend connects to the database. Access rules live in one place, the store layer, which scopes user data to the current user or couple. More detail is in [docs/architecture.md](docs/architecture.md) and the [decision records](docs/adr); these documents are in Turkish, except ADR-002.

## Technical highlights

- **Moved off Supabase to a self-hosted stack.** Data access, auth, file storage and cron jobs were replaced with code in this repository. [ADR-003](docs/adr/ADR-003-self-hosted-stack.md) explains the reasons, the costs and two silent type mismatches found on the way.
- **Retries do not create duplicates.** The app saves an operation ID and the exact request before sending it. The backend records that ID in the same transaction as the memory, so a retry returns the original result, and the same ID with different content gets `409`. See the [migration](backend/db/migrations/0003_memory_write_operations.sql), the [client logic](mobile/src/utils/memorySubmission.ts) and the [concurrency tests](backend/tests/test_memory_write_operations.py).
- **Two stores, one contract.** An in-memory store and the PostgreSQL store implement the same protocol. A [parity test](backend/tests/test_db_store_integration.py) runs one scenario through both and compares the results.
- **Rotating refresh tokens.** Each refresh replaces the token, and only its hash is stored. Reusing a replaced token closes every session. Access tokens carry a session version, so a password change invalidates them immediately. See [routes](backend/app/api/routes/auth.py) and [token logic](backend/app/services/auth.py).
- **Signed file tickets.** Private uploads and downloads use short-lived HMAC tickets tied to one operation and one path. Upload tickets also fix the size limit and content type, and the first bytes of the file are checked. See [storage.py](backend/app/services/storage.py).
- **Android countdown widget.** A native [Expo module](mobile/modules/darling-countdown-widget) in Kotlin and Java. It is off by default, makes no network requests, and stores only a date, a time zone and validity times: no names or titles.

## Quick start

You need Docker, Python 3 (for one command) and Node.js 22. The Android build also needs the Android SDK and JDK 17.

### 1. Backend

```bash
git clone https://github.com/BedirhanUYGUN/bizim-anilarimiz.git
cd bizim-anilarimiz
cp .env.example .env
```

Generate the four empty secrets. The command is the same in bash and PowerShell and leaves filled values alone. Depending on your system, `python` may be `python3` or `py`.

```bash
python -c "import re,secrets,pathlib; p=pathlib.Path('.env'); p.write_text(re.sub(r'(?m)^(POSTGRES_PASSWORD|JWT_SECRET|STORAGE_SIGNING_SECRET|INTERNAL_JOB_TOKEN)=$', lambda m: m[0]+secrets.token_urlsafe(48), p.read_text('utf-8')), 'utf-8')"
```

```bash
docker compose up --build
```

This starts PostgreSQL, applies the migrations, then starts the API and the scheduler. The API runs at `http://127.0.0.1:8000`, with interactive docs at `/docs`. No email is sent unless you set a Resend key; sign-up works without it.

### 2. Mobile app

```bash
cd mobile
cp .env.example .env
npm ci
npm run android
```

Before you build, set the API address for your device. Signed file links are built from `PUBLIC_API_BASE_URL`, so both values must match:

| Device | `EXPO_PUBLIC_API_URL` in `mobile/.env` and `PUBLIC_API_BASE_URL` in the root `.env` |
|---|---|
| Android emulator | `http://10.0.2.2:8000` |
| Physical phone on the same network | `http://<your computer's local IP>:8000` |

For a physical phone, also set `API_BIND=0.0.0.0` in the root `.env`, because the API listens only on your own computer by default. Set `AUTH_DEV_FALLBACK_ENABLED=false` there too: the development shortcut lets anyone who can reach the API act as any user. Run `docker compose up -d` after changing the root `.env`.

Optional settings and build notes:

- **Maps:** `GOOGLE_MAPS_ANDROID_API_KEY` is optional. Without it, Android builds show an explanation instead of the map. Rebuild after changing it.
- **Expo Go:** the countdown widget and push notifications do not work there, so use the development build that `npm run android` creates. Expo Go uses its own map key, so it does not test yours.
- **Push:** off by default. The steps are in [mobile/.env.example](mobile/.env.example).
- **EAS cloud builds:** `mobile/.env` is not uploaded. Add the variables to EAS separately and replace the example addresses in [mobile/eas.json](mobile/eas.json).

## Tests

Backend, using a virtual environment:

```bash
cd backend
python -m venv .venv
# macOS/Linux: source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -e ".[dev]"
python -m ruff check .
python -m pytest -q
```

PostgreSQL tests are skipped unless `TEST_DATABASE_URL` is set. They empty the tables, so give them their own database. With the stack running, from the repository root:

```bash
docker compose exec db createdb -U darling darling_test
```

Then set this in the root `.env` and run pytest again:

```env
TEST_DATABASE_URL=postgresql://darling:${POSTGRES_PASSWORD}@127.0.0.1:5433/darling_test
```

Mobile lint, type check and tests, including the web page tests:

```bash
cd mobile
npm run ci
```

[GitHub Actions](.github/workflows/ci.yml) runs both suites, bundles the app for Android and iOS, and builds the Docker image.

## Project structure

```text
backend/
  app/            API routes, schemas and services
  db/migrations/  PostgreSQL schema
  scripts/        migration runner and scheduler
  tests/
mobile/
  app/            screens (Expo Router)
  src/            API client, components, hooks and state
  modules/        native Android widget
web/              static pages for invites, password reset and email verification
docs/             architecture notes and decision records
```

## Known limitations

- The iOS app has not been tested natively. CI only checks that its JavaScript bundle builds.
- Push delivery and performance have not been verified on physical devices.
- There is no end-to-end encryption. Whoever runs the server can read the data, including time capsules.
- `npm audit` reports vulnerabilities in the mobile dependencies.

## About this repository

The Git history was cleaned before publication: personal information and server-specific files were removed, and commit dates were kept.

## License

Copyright 2026 Bedirhan Uygun. The project is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share it for noncommercial purposes; commercial use is not permitted.
