# ZAP re-scan of a local main instance (2026-12-09)

Re-run of the 2026-12-08 baseline on current main (554222c87a), same method: walkthrough demo copy (scratch DB on local PostgreSQL 19, API on :3000, web on :5174 via the Vite dev server, mocks off), OWASP ZAP 2.17.1 daemon, spider + passive scan of both targets. Raw alerts in the sibling JSON files.

## Results

- High/Critical: 0 (unchanged).
- Web :5174 — 10 Medium: "Content Security Policy (CSP) Header Not Set" x5, "Missing Anti-clickjacking Header" x5. 8 Low: "X-Content-Type-Options Header Missing". Informational: Modern Web Application x5, Information Disclosure - Suspicious Comments x1 (Vite's own /@vite/client dev bundle, a rollup-ecosystem comment; benign dev-tooling artifact).
- API :3000 — 0 alerts (unchanged).

## Comparison with the 2026-12-08 baseline

No new alert types. Counts are higher only because this spider crawled more routes (8 URLs vs ~3-4): the same two medium header types and the same low type, same root cause. These mediums/lows are the territory of the still-unmerged #3551 (fix/zap-security-headers) and will keep reappearing on main until it merges.

## Caveats (same as the baseline)

The demo runs the Vite dev server; production security headers are nginx's responsibility, so these findings describe the dev path. The scan is unauthenticated and passive; a follow-up active/authenticated scan is possible.

## Addendum: active + authenticated follow-up (same day, same instance)

Active unauthenticated scan of both targets: 0 high/critical. Additions over the passive results above: "HTTP Only Site" x1 on :3000 (medium; the demo is plain http://localhost, production terminates TLS at nginx) and "User Agent Fuzzer" informational instances across the 6 API URLs. No injection or XSS findings on the reachable surface. Raw alerts in 2026-12-09-zap-active-local.json.

Authenticated pass: signed in as the walkthrough System Admin (employee 9001) and replayed 8 authenticated API endpoints through the proxy (/me/notification-prefs, /auth/session, /dashboard, /notifications, /sites, /registers, /me/calendar-feed, /admin/web-push, all 200). Passive scan of the authenticated responses: clean, zero new alerts. API responses carry proper security headers (X-Frame-Options DENY, X-Content-Type-Options nosniff).

Caveats: the crawlable surface is small (7-8 URLs per target; SPA front end, no API spec fed to ZAP), and no forced-user authenticated active scan was possible (the daemon's session API rejected session seeding), so authenticated coverage is passive-only.
