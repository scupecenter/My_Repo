# Rate limits (S-3 of the security review, migration 0913)

Two layers keep a stolen session, a runaway client or a flooded address from hammering the expensive routes.

## Per person, in the API (Settings > Security > Limits)

Three ops limits, each per person per minute, 0 = no limit:

| Key | Default | Range | Guards |
|---|---|---|---|
| `rate.export_per_minute` | 10 | 0-600 | Starting a Master export (`POST /exports/master`) |
| `rate.import_per_minute` | 10 | 0-600 | Uploading a Master file (`POST /master-import/runs`) and applying a run (`POST /master-import/runs/:id/apply`) |
| `rate.search_per_minute` | 60 | 0-6000 | The global search (`GET /search`, `POST /search/site-ids`) |

Over the limit the API answers 429 `rate_limited` with `Retry-After` and writes a System Log row (`export_rate_limited`, `import_rate_limited`, `search_rate_limited`). The limiter is in memory in the one API process: it resets on restart and does not share state across processes. The deployment is one server, so that is accepted; if the API ever runs as several processes, the limiter must move to shared state. Ordinary reads are not limited.

## Per address, in nginx (installer)

The installer writes `/etc/nginx/conf.d/gsdn-pmis-limits.conf` with three zones and references them from the site:

- `gsdn_api` (30 requests/second per address, burst 60) and `gsdn_conn` (50 connections per address) on `location /api/`.
- `gsdn_auth` (10 requests/minute per address, burst 20) on `location /api/v1/auth/`, `location /api/v1/email-in` and `location /api/v1/public/`. The API's own progressive sign-in limiter still applies inside; nginx is the outer layer.

To relax a limit, edit the zone line in `gsdn-pmis-limits.conf` and `nginx -t && systemctl reload nginx`. The installer rewrites the file on each run.

## Not limited here

- The review mentioned OCR: the product has no OCR route (document text extraction runs inside the indexed search path, covered by `rate.search_per_minute`).
- Export downloads and ordinary page reads: a finished export is a stored file, served cheap.
