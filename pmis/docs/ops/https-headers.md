# HTTPS security headers (nginx)

The API does not set `Strict-Transport-Security`: nginx ends TLS in front of it, and the installer (`tools/install/install-ubuntu.sh`) writes the headers there.

The HTTPS server sends `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, and (SEC27-05) `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless` and `Cross-Origin-Resource-Policy: same-origin`. The API sends the same four SEC27-05 headers on every answer.
nginx drops server-level `add_header` lines inside a `location` that has its own `add_header`. So `/assets/`, `/mockServiceWorker.js`, `/sw.js` and `/manifest.webmanifest` (Field mode, 0411: both `no-cache`) and `/index.html` repeat the headers (SEC-5, phase 1 security review; SEC27-05 added four more). `/api/` sets none of its own and inherits them.

A server whose subdomains cannot all serve HTTPS opts out once with `HSTS_INCLUDE_SUBDOMAINS=off` on the installer command line; the choice is kept in `install.conf`, so updates keep it.

Check on a live server:

    curl -sI https://SERVER/ | grep -i -E 'strict-transport|x-content-type|x-frame|referrer-policy'
    curl -sI https://SERVER/assets/<any file> | grep -i strict-transport

If you add a location with its own `add_header`, repeat the header lines there. `tools/install/test-nginx-headers.sh` (also run by CI) fails when one is missing.

## Content-Security-Policy (SEC-3)

A fresh server enforces the policy by default (`Content-Security-Policy`), so anything the policy does not allow is blocked. An upgrade keeps the mode the server already had (kept in `install.conf`); a server that was report-only stays report-only until `sudo CSP_MODE=enforce ./install-ubuntu.sh`. `CSP_MODE=off` removes the header, `CSP_MODE=report-only` goes back to only reporting.

Violations, blocked or only reported, are posted to `POST /api/v1/csp-report`; the API logs a short line (`csp violation ... directive=... blocked=<origin> page=<path>`) the first time and every 100th time it sees the same one.

    sudo journalctl -u sham-api | grep 'csp violation'


Since 2026-11-30 (migration 1121) the choice is also switched in **Settings > Security > Scan and page policy** (System Admin, reason and step-up, audited `security_options_update`), the installer default is enforce on a fresh server and an upgrade keeps the mode it had. The switch writes the mode to `/etc/sham/csp-mode`; the `sham-pmis-csp.path` unit then runs `/usr/local/sbin/sham-pmis-csp-mode`, which rewrites the nginx include and reloads, so the served header flips within seconds. A failed apply leaves the setting unchanged (503). `CSP_MODE` on the installer command line stays the install-time choice and the way to turn the header `off`; the installer sets the unit up on its next run.
When a real change needs a new source, diagnose with `CSP_MODE=report-only` first, then widen the policy line and turn enforce back on. The policy allows only this server's own scripts and style elements (`style-src-elem 'self'`); inline style attributes stay allowed (`style-src-attr 'unsafe-inline'`) because React sets dynamic widths and colours as style attributes, which a nonce or hash cannot cover. It also allows this server's own images (also `data:` and `blob:`), fonts, connections, and `blob:` frames for the PDF preview. Anything from another origin shows up as a violation: if one is added to the product later, the policy line in `install-ubuntu.sh` must be changed with it.

## Permissions-Policy, COOP/COEP/CORP, CORS and the production guard (SEC27-05..08)

The four headers are **settings**, not fixed text: installer answers `PERMISSIONS_POLICY`, `CROSS_ORIGIN_OPENER_POLICY`, `CROSS_ORIGIN_EMBEDDER_POLICY` and `CROSS_ORIGIN_RESOURCE_POLICY` (kept in `install.conf`, written to nginx and to `sham.env` for the API, so both agree). Defaults: camera/microphone/display-capture/fullscreen/clipboard-write for this origin only, every other powerful feature off; COOP `same-origin`, COEP `credentialless` (cross-origin map tiles still load, without credentials; `require-corp` is available), CORP `same-origin`.

CORS (SEC27-06): `CORS_ALLOWED_ORIGINS` is **empty by default** — no cross-origin browser read is granted and preflights are refused. Listing exact origins (`https://partner.example`, comma-separated, never `*`) echoes that origin with credentials on API answers.

Production guard (SEC27-08): a production API refuses to start with `COOKIE_SECURE=false`, a non-https CORS origin, a non-https `APP_BASE_URL`/`APP_URL`, or a weakened/off SEC27-05 header; the installer likewise refuses weakened header values. Development keeps the freedom.

Unified log view (SEC27-07): `GET /api/v1/security-audit-log` merges the Audit Log and the security log newest-first (`source=all|audit|security`, common filters `from`/`to`/`q`/`ip`), each half under its own reader rules and read-auditing.
