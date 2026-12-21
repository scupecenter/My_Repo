# Per-person rate limits on heavy routes (S-3 of the security review, migration 0913, no contract change)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Three ops limits guard the expensive authenticated routes, per person per minute, 0 = no limit: `rate.export_per_minute` (default 10, Master export start), `rate.import_per_minute` (default 10, Master import upload and apply) and `rate.search_per_minute` (default 60, global search and site-id lookup). They live in the existing Settings > Security > Limits list (`ops_limits_catalogue()` patched in place, same pattern as the thumbnail limit of 0571) and are enforced by the API's RateLimiter (database-backed since migration 1380): over the limit the route answers 429 `rate_limited` with `Retry-After` and a System Log row, before any heavy work starts.

nginx gains the outer layer in the installer: per-address zones (general API 30 r/s burst 60, 50 connections; sign-in, email-in and public intake 10/minute burst 20) written to `conf.d/sham-limits.conf`.

No new table; the ops-limit value rows are part of the settings kept by a reset. The in-memory limiter (one process, resets on restart) matches the one-server deployment and is documented in `docs/ops/rate-limits.md`.
