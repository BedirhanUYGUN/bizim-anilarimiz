# web/ — Auth Callback & Landing Layer

Static web layer for `bizimanilarimiz.example.com`. Serves four purposes:

1. **Password reset landing** (`/reset-password`) — Supabase sends users here after clicking the reset email. The page completes the token exchange in-browser, updates the password, then offers a deep link back to the app.
2. **Email confirmation landing** (`/auth-confirm`) — Supabase sends new users here after clicking the signup confirmation email. The page validates the callback, signs out, and sends the user back to the app to log in.
3. **App landing page** (`/`) — Simple marketing page with a deep link CTA to open the app.
4. **Legal pages** — Publicly indexable KVKK-compliant legal pages:
   - `privacy.html` — Gizlilik Politikası (Privacy Policy)
   - `terms.html` — Kullanım Koşulları (Terms of Service)

## Cloudflare Pages Setup

| Setting | Value |
|---------|-------|
| Build command | *(empty — no build step)* |
| Output / publish directory | `web` |
| Root directory | *(repo root)* |
| Environment variables | None required (public keys are inlined) |

Custom domain: `bizimanilarimiz.example.com`

## Local Testing

```bash
cd web
python -m http.server 8000
# then open http://localhost:8000
```

For `reset-password.html` or `auth-confirm.html` to work locally, you need a real Supabase auth link (`#access_token=...` or `?code=...`). You can generate one from Supabase Auth.

## Public Keys

`js/supabase-config.js` contains the **publishable anon key** (`sb_publishable_...`) — this is safe to commit. It is not a secret; Supabase Row Level Security enforces access control on the database side. Do **not** commit the service-role key here.

## Phase 2 — Universal / App Links (deferred)

When Universal Links (iOS) and App Links (Android) are configured:

- Add `.well-known/apple-app-site-association` (requires Apple Team ID + App Bundle ID)
- Add `.well-known/assetlinks.json` (requires Android SHA-256 fingerprint)
- Update `mobile/app.json` with `intentFilters` (Android) and `associatedDomains` (iOS)
- At that point the reset email will open directly in the app rather than the browser

These files are intentionally absent until the signing credentials are available.
