# HTTPS security headers (nginx)

The API does not set `Strict-Transport-Security`: nginx ends TLS in front of it, and the installer (`tools/install/install-ubuntu.sh`) writes the headers there.

The HTTPS server sends `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: same-origin`.
nginx drops server-level `add_header` lines inside a `location` that has its own `add_header`. So `/assets/`, `/mockServiceWorker.js`, `/sw.js` and `/manifest.webmanifest` (Field mode, 0411: both `no-cache`) and `/index.html` repeat the four headers (SEC-5, phase 1 security review). `/api/` sets none of its own and inherits them.

A server whose subdomains cannot all serve HTTPS opts out once with `HSTS_INCLUDE_SUBDOMAINS=off` on the installer command line; the choice is kept in `install.conf`, so updates keep it.

Check on a live server:

    curl -sI https://SERVER/ | grep -i -E 'strict-transport|x-content-type|x-frame|referrer-policy'
    curl -sI https://SERVER/assets/<any file> | grep -i strict-transport

If you add a location with its own `add_header`, repeat the four lines there. `tools/install/test-nginx-headers.sh` (also run by CI) fails when one is missing.

## Content-Security-Policy (SEC-3)

A fresh server enforces the policy by default (`Content-Security-Policy`), so anything the policy does not allow is blocked. An upgrade keeps the mode the server already had (kept in `install.conf`); a server that was report-only stays report-only until `sudo CSP_MODE=enforce ./install-ubuntu.sh`. `CSP_MODE=off` removes the header, `CSP_MODE=report-only` goes back to only reporting.

Violations, blocked or only reported, are posted to `POST /api/v1/csp-report`; the API logs a short line (`csp violation ... directive=... blocked=<origin> page=<path>`) the first time and every 100th time it sees the same one.

    sudo journalctl -u sham-api | grep 'csp violation'

When no unexpected line appears after normal use in English and Arabic, turn it on: `sudo CSP_MODE=enforce ./install-ubuntu.sh` (kept in `install.conf`; `CSP_MODE=off` removes it, `CSP_MODE=report-only` goes back). The policy allows only this server's own scripts, styles (inline styles are needed by React), images (also `data:` and `blob:`), fonts, connections, and `blob:` frames for the PDF preview. Anything from another origin shows up as a violation: if one is added to the product later, the policy line in `install-ubuntu.sh` must be changed with it.

When a real change needs a new source, diagnose with `CSP_MODE=report-only` first, then widen the policy line and turn enforce back on.

Since 2026-11-30 (migration 1121) the choice is also switched in **Settings > Security > Scan and page policy** (System Admin, reason and step-up, audited `security_options_update`), report-only by default. The switch writes the mode to `/etc/gsdn-pmis/csp-mode`; the `gsdn-pmis-csp.path` unit then runs `/usr/local/sbin/gsdn-pmis-csp-mode`, which rewrites the nginx include and reloads, so the served header flips within seconds. A failed apply leaves the setting unchanged (503). `CSP_MODE` on the installer command line stays the install-time choice and the way to turn the header `off`; the installer sets the unit up on its next run.
When a real change needs a new source, diagnose with `CSP_MODE=report-only` first, then widen the policy line and turn enforce back on. The policy allows only this server's own scripts and style elements (`style-src-elem 'self'`); inline style attributes stay allowed (`style-src-attr 'unsafe-inline'`) because React sets dynamic widths and colours as style attributes, which a nonce or hash cannot cover. It also allows this server's own images (also `data:` and `blob:`), fonts, connections, and `blob:` frames for the PDF preview. Anything from another origin shows up as a violation: if one is added to the product later, the policy line in `install-ubuntu.sh` must be changed with it.
