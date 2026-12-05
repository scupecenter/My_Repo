# Per-person rate limits on heavy routes (S-3 of the security review, migration 0913, no contract change)

Three ops limits guard the expensive authenticated routes, per person per minute, 0 = no limit: `rate.export_per_minute` (default 10, Master export start), `rate.import_per_minute` (default 10, Master import upload and apply) and `rate.search_per_minute` (default 60, global search and site-id lookup). They live in the existing Settings > Security > Limits list (`ops_limits_catalogue()` patched in place, same pattern as the thumbnail limit of 0571) and are enforced by the API's RateLimiter (database-backed since migration 1380): over the limit the route answers 429 `rate_limited` with `Retry-After` and a System Log row, before any heavy work starts.

nginx gains the outer layer in the installer: per-address zones (general API 30 r/s burst 60, 50 connections; sign-in, email-in and public intake 10/minute burst 20) written to `conf.d/gsdn-pmis-limits.conf`.

No new table; the ops-limit value rows are part of the settings kept by a reset. The limiter stores its windows in PostgreSQL (migration 1380, `docs/spec/rate-limit-store.md`).
Status (checked against main 2026-12-04): built, code found: migration 0913 (`heavy_rate_limits`) and `rate.export_per_minute` in `apps/api/src/exports/master-export.service.ts`.

Three ops limits guard the expensive authenticated routes, per person per minute, 0 = no limit: `rate.export_per_minute` (default 10, Master export start), `rate.import_per_minute` (default 10, Master import upload and apply) and `rate.search_per_minute` (default 60, global search and site-id lookup). They live in the existing Settings > Security > Limits list (`ops_limits_catalogue()` patched in place, same pattern as the thumbnail limit of 0571) and are enforced by the API's RateLimiter (database-backed since migration 1380): over the limit the route answers 429 `rate_limited` with `Retry-After` and a System Log row, before any heavy work starts.

nginx gains the outer layer in the installer: per-address zones (general API 30 r/s burst 60, 50 connections; sign-in, email-in and public intake 10/minute burst 20) written to `conf.d/gsdn-pmis-limits.conf`.

No new table; the ops-limit value rows are part of the settings kept by a reset. The in-memory limiter (one process, resets on restart) matches the one-server deployment and is documented in `docs/ops/rate-limits.md`.
