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
