# ADR-002 — Web Auth Callback Layer on Cloudflare Pages

**Status:** Accepted  
**Date:** 2026-04-28  
**Authors:** Mimar (architect), Mobile agent

---

## Context

Supabase password reset emails require a `redirectTo` URL that opens in a browser. The previous implementation used `Linking.createURL("reset-password")`, producing a custom-scheme deep link (`bizimanilarimiz://reset-password`). Email clients and desktop browsers silently block or ignore custom-scheme URLs in password reset emails, making the reset flow broken in practice.

A publicly accessible HTTPS landing page is required so that:
1. Email clients open a real browser URL (always works).
2. The browser completes the Supabase token exchange.
3. The user is then offered a deep link (`bizimanilarimiz://`) back into the app.

The project is a mobile-first monorepo (Expo / React Native). There is no existing web frontend. Adding a minimal static layer avoids pulling in a full web framework.

---

## Decision

We deploy a **10-file static site** under `web/` to Cloudflare Pages, served at `bizimanilarimiz.example.com`. The site contains:

- `/` — Landing / marketing page with a deep-link CTA.
- `/reset-password` — Password reset form that uses `@supabase/supabase-js` via `esm.sh` (no bundler needed), parses the `#access_token` / `#refresh_token` / `type=recovery` fragment, calls `setSession()` then `updateUser({ password })`, then `signOut()`.
- `/404` — Branded 404 page.
- `_headers` — Cloudflare Pages security headers (CSP, X-Frame-Options, etc.).
- `robots.txt` — Disallows `/reset-password` from crawlers.

`AuthContext.tsx` is updated to point `resetPasswordForEmail(redirectTo:)` at this HTTPS URL instead of the custom-scheme deep link.

The publishable anon key (`sb_publishable_...`) is inlined in `js/supabase-config.js`. This is intentional — it is not a secret; all access control is enforced by Supabase Row Level Security.

---

## Consequences

### Positive

- Password reset emails work in all email clients and browsers without exception.
- Zero build-step deployment; `web/` is pure HTML + CSS + ES modules — easy to maintain.
- Cloudflare Pages free tier is sufficient; no infrastructure cost.
- Security headers (CSP, no-store on reset page, X-Robots noindex) are applied at the CDN layer without any server code.
- Phase 2 (Universal Links / App Links) can be added incrementally: just add `.well-known/` files and update `app.json` without changing this architecture.

### Negative / Trade-offs

- One more deployment target to manage (Cloudflare Pages alongside backend and Expo).
- The password reset flow now requires an internet-accessible domain, so offline or local-only setups must use the Supabase dashboard to test.
- `mobile/app/reset-password.tsx` and the `passwordRecoveryMode` state in `AuthContext` remain in the codebase. They are needed for Phase 2 (Universal Links), but are currently unreachable from the email-reset flow. This is intentional — they are not dead code.

---

## Alternatives Considered

### Next.js / React web frontend
**Rejected.** The project has no web product surface. Adding Next.js for a single password reset page introduces significant build complexity, dependency footprint, and an ongoing maintenance burden with no product benefit.

### Netlify / Vercel
**Rejected.** Cloudflare Pages is already used for DNS (`example.com`). Using the same provider for the static site keeps DNS management and deployment in one place. Netlify and Vercel offer no meaningful advantage here.

### Custom-scheme-only (original approach)
**Rejected.** Custom-scheme deep links (`bizimanilarimiz://`) in `redirectTo` are blocked or stripped by most email clients (Gmail, Outlook, Apple Mail on some platforms) for security reasons. The reset email either shows a dead link or no link at all.

### Backend FastAPI route (`/auth/reset-password`)
**Rejected.** The FastAPI backend is a BFF (Backend For Frontend) and does not serve HTML. Templating HTML responses from FastAPI would mix concerns, require Jinja2 or similar, and produce a much heavier deployment change. A static CDN page is the correct layer for this UI.

---

## References

- Supabase Auth: `resetPasswordForEmail` — https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail
- Cloudflare Pages `_headers` spec — https://developers.cloudflare.com/pages/configuration/headers/
- ADR-001: BFF Pattern — `docs/adr/ADR-001-bff-pattern.md`
- ADR-003: the pages now call our own API instead of Supabase — `docs/adr/ADR-003-self-hosted-stack.md`
