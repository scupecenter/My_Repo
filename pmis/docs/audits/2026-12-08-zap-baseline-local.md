# ZAP baseline scan, local instance

Date: 2026-12-08. Scope: unauthenticated OWASP ZAP baseline (classic spider + passive scan) against a local demo instance of `main`, run in an isolated sandbox. No server, no real database, no real data. Ordered by the owner as the isolated ZAP run the security phase owed.

## What was tested

- Commit: `43ccb2ccc9aacc672674a51469a7da7f032cc42e` (tip of `main` at scan time 08:39 EET, "Field mode: offline forms with signature (1496) and offline register entry (1502) (restack of #1120) (#3359)").
- Instance: scratch PostgreSQL 16.16 cluster on 127.0.0.1:5433; database `pmis_walk` built from the commit's migrations with `tools/walkthrough/builddb.sh` (roles, full migration chain, `db/sql/app_grants.sql`) and seeded with `tools/walkthrough/seed.cjs`. API (NestJS, `npm run build`, `dist/main.js` with the walkthrough env) on 127.0.0.1:3000, health all-ok. Web (Vite dev server, `VITE_USE_MOCKS=false`, proxying `/api` to the API) on 127.0.0.1:5174.
- Scanner: OWASP ZAP 2.17.1 daemon (Temurin JRE 17.0.21) on 127.0.0.1:8090, driven over the REST API: access the target, classic spider to completion, passive-scan queue drained, alerts collected. No authentication, no active scan.
- Raw alert JSON: `2026-12-08-zap-baseline-local-web.json` (web target) and `2026-12-08-zap-baseline-local-api.json` (API target), stored next to this report.

## Findings by severity

Web target `http://127.0.0.1:5174/` (7 URLs spidered: `/`, `/robots.txt`, `/sitemap.xml`, `/manifest.webmanifest`, `/src/main.tsx`, `/@vite/client`, plus the root redirect):

- High / Critical: none.
- Medium (2 classes, 6 instances):
  - Content Security Policy (CSP) Header Not Set: `/`, `/robots.txt`, `/sitemap.xml`.
  - Missing Anti-clickjacking Header (`X-Frame-Options`): `/`, `/robots.txt`, `/sitemap.xml`.
- Low (1 class, 6 instances):
  - `X-Content-Type-Options` Header Missing: `/`, `/robots.txt`, `/sitemap.xml`, `/manifest.webmanifest`, `/src/main.tsx`, `/@vite/client`.
- Informational (2 classes, 4 instances):
  - Modern Web Application x3 (the SPA fallback answer).
  - Information Disclosure - Suspicious Comments x1: inside Vite's own `/@vite/client` bundle (a rollup ecosystem comment in the dev tooling, not product code).

API target `http://127.0.0.1:3000/api/v1/health` (3 URLs): zero alerts. The API sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-store` and `Referrer-Policy: no-referrer` itself (`apps/api/src/common/request-id.ts`).

## Classification: dev-server-only, no product change

Every Medium and Low alert is on the Vite dev-server surface, which sets no security headers in dev mode; `/robots.txt` and `/sitemap.xml` answered the SPA fallback page. The production deployment sets all of the reported headers in the nginx site written by `tools/install/install-ubuntu.sh`:

- `Content-Security-Policy` (SEC-3; `CSP_MODE=enforce` on a fresh server, `report-only` optional),
- `X-Frame-Options: DENY`,
- `X-Content-Type-Options: nosniff`,
- `Referrer-Policy: same-origin`,
- `Strict-Transport-Security`,

on the HTTPS server and on every location with its own `add_header`, which `tools/install/test-nginx-headers.sh` (SEC-5) verifies. The API answers carry the same hardening headers even without nginx. No header fix is needed on the production path; the alerts classify as dev-only.

## Limitations and follow-up

- Unauthenticated surface only: the app sits behind sign-in and the classic spider does not run the SPA's JavaScript routes, so the scanned surface is the login shell and static assets. An authenticated run (session context + AJAX spider, ideally against the production-built bundle behind nginx rather than the Vite dev server) is the meaningful follow-up.
- Baseline is passive; no active attack scan was run.
- Environment notes for reproduction: the walkthrough scripts assume the `pmis_app` role does not pre-exist as NOLOGIN (fix: `ALTER ROLE pmis_app LOGIN PASSWORD 'walk-pass'` when reusing a cluster), and Vite 8 binds `[::1]` only by default (start it with `--host 127.0.0.1` for IPv4-only clients such as the JVM).

## Reproduce

```
pmis/tools/walkthrough/builddb.sh pmis_walk            # roles + migrations + grants
WALK_ENV=$HOME/walk/api.env node pmis/tools/walkthrough/seed.cjs
cd pmis/apps/api && npm ci && npm run build && node --env-file=$HOME/walk/api.env dist/main.js
cd pmis/apps/web && npm ci && VITE_USE_MOCKS=false VITE_PROXY_TARGET=http://127.0.0.1:3000 npx vite --port 5174 --host 127.0.0.1
zap.sh -daemon -host 127.0.0.1 -port 8090 -config api.key=<key>   # then spider + passive scan over the ZAP API
```

## Follow-up, same day: authenticated API sweep (12:20 EET)

The authenticated run this report owed: a local sign-in (`9001`, the walkthrough admin) and one authenticated GET for every GET path of `contracts/openapi.yaml` through the ZAP proxy - 461 of 488 paths (the 27 export/bundle/download/file/pdf paths skipped as heavy), placeholders filled with the admin's own ids. Status mix across the slices: about 55-70% 200, the rest 404/409/422 from placeholder parameters; no 5xx and no 429 in any slice. **Zero passive alerts** (`2026-12-08-zap-baseline-local-api-authenticated.json`): every response carries the API's own hardening headers (`request-id.ts`), and no passive rule (cookie, disclosure, CORS, cache, timestamp) fired on any authenticated answer.

Scope honesty: passive scan only, GETs only, one placeholder set - it is the authenticated complement of the baseline, not a substitute for an active scan or for the production-built bundle behind nginx.
