# Bizim Anilarimiz API

FastAPI backend scaffold for the MVP.

## Development notes

- Main store implementation is `SupabaseStore`.
- Authentication accepts Supabase bearer tokens and can optionally fall back to `X-User-Id`.
- SQL schema and RLS policies live under `../supabase/migrations`.
