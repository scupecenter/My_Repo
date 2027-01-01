# Rate limits (S-3 of the security review, migration 0913)

Two layers keep a stolen session, a runaway client or a flooded address from hammering the expensive routes.

## Per person, in the API (Settings > Security > Limits)

Ops limits, each per minute, 0 = no limit (an admin can raise or remove any of them):

| Key | Default | Range | Guards |
|---|---|---|---|
| `rate.export_per_minute` | 10 | 0-600 | Starting a Master export (`POST /exports/master`) |
| `rate.import_per_minute` | 10 | 0-600 | Uploading a Master file (`POST /master-import/runs`) and applying a run (`POST /master-import/runs/:id/apply`) |
| `rate.search_per_minute` | 60 | 0-6000 | The global search (`GET /search`, `POST /search/site-ids`) |
| `rate.global_per_minute` | 1200 | 0-60000 | Every API route, per signed-in person (ARCH46-25, migration 99998) |
| `rate.global_ip_per_minute` | 6000 | 0-300000 | Every API route, per address, public routes included (ARCH46-25) |

Over the limit the API answers 429 `rate_limited` with `Retry-After` and writes a System Log row (`export_rate_limited`, `import_rate_limited`, `search_rate_limited`, `global_rate_limited`). The limiter keeps its windows in the PostgreSQL database (table `rate_limit_events`, migration 1380; no Redis): a restart of the API does not reset them and several API processes share them. See "Where the counters live" below. Ordinary reads sit under the general limit only, whose defaults sit far above ordinary use.

## Per address, in nginx (installer)

The installer writes `/etc/nginx/conf.d/sham-limits.conf` with three zones and references them from the site:

- `sham_api` (30 requests/second per address, burst 60) and `sham_conn` (50 connections per address) on `location /api/`.
- `sham_auth` (10 requests/minute per address, burst 20) on `location /api/v1/auth/`, `location /api/v1/email-in`, `location /api/v1/public/`, `location /api/v1/csp-report` and `location /api/v1/inbound/`. The API's own progressive sign-in limiter still applies inside; nginx is the outer layer.

To relax a limit, edit the zone line in `sham-limits.conf` and `nginx -t && systemctl reload nginx`. The installer rewrites the file on each run.

## Not limited here

- The review mentioned OCR: the product has no OCR route (document text extraction runs inside the indexed search path, covered by `rate.search_per_minute`).
- Export downloads and ordinary page reads: a finished export is a stored file, served cheap.

## Where the counters live

Every limiter in the API (sign-in, two-factor, password reset, invitations, passkeys, new-device code, public pages, CSP reports, and the three heavy-route limits above) uses one service, `RateLimiter`, which stores one row per counted attempt (`kind = 'hit'`) or failed sign-in (`kind = 'fail'`) in `rate_limit_events` (key, kind, time in milliseconds).

- The check and the insert run under one advisory lock per key, so parallel requests cannot all pass. A refused attempt is not recorded.
- The rows are written outside the request transaction, so a failed or rolled-back request still counts.
- Rows older than their window are deleted on the next check of the same key; once a minute every row older than 24 hours is deleted. The table holds labels (an address, a user id or a masked identifier), no passwords and no tokens.
- Attempts that are running right now (the sign-in reservation that keeps parallel attempts from passing together) are kept in the API process and end with the request.
- The numbers are unchanged and stay in Settings > Security > Limits (`login.*`, `rate.*`). If the database cannot be read, the limited route fails with a server error instead of running unlimited.

## Access (hardening)
Row security is on and forced on `rate_limit_events`. The application role (`pmis_app`) has no right on the table. The limiter reaches it only through five definer functions with EXECUTE for `pmis_app`: `rl_hit`, `rl_fail_state`, `rl_fail_add`, `rl_reset`, `rl_sweep` (the pattern of the Idempotency-Key store, 1406). This also satisfies the RLS coverage check without touching `tools/rls-allowlist.txt`. The table is KEEP in the data reset plan (transient state, no site data). `rl_reset` can wipe every window; it was already possible with the earlier plain grant.

## Upload/AI memory budget (ARCH46-24, migration 99999)

Uploads and AI image JSON allocate memory in proportion to their declared
size, so they sit under an in-flight budget in Settings > Security > Limits,
enforced before any body is read (a refusal allocates nothing, writes
nothing, and answers 429 `memory_budget_exceeded` with `Retry-After`):

| Key | Default | Range | Guards |
|---|---|---|---|
| `upload.json_max_kb` | 100 | 0-10240 | General JSON parser ceiling |
| `upload.ai_doc_json_max_mb` | 15 | 0-256 | AI doc-reading JSON ceiling |
| `upload.ai_visual_json_max_mb` | 56 | 0-512 | AI visual-inspection JSON ceiling |
| `upload.inbound_file_max_mb` | 8 | 0-256 | Inbound raw file ceiling |
| `upload.heavy_threshold_kb` | 1024 | 0-65536 | Declared size above which a request reserves budget |
| `upload.heavy_max_concurrent` | 8 | 0-256 | Heavy requests in flight at once |
| `upload.heavy_memory_budget_mb` | 256 | 0-8192 | Total declared heavy bytes in flight |

0 removes any ceiling or cap. Undeclared (chunked) multipart/octet-stream
bodies reserve their route ceiling, so chunking cannot walk around the
budget. The reservation is per API process and ends with the response.
