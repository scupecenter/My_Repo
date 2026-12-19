# ZAP authenticated active scan, local demo (2026-12-09)

Follow-up of the baseline audits (2026-12-08, 2026-12-09): the earlier passes were unauthenticated or
passive-only because the daemon refused session seeding. This pass is an authenticated ACTIVE scan.

## Method

Local demo instance of main (the walkthrough tool: API :3000, walkthrough System Admin, employee 9001),
ZAP 2.17.1 daemon. Driven by `tools/zap/authenticated-scan.mjs`:

1. A ZAP context over the API with cookie-based session management and the daemon's native
   `jsonBasedAuthentication` (POST `/api/v1/auth/local/login`), logged-out indicator `"code":"unauthenticated"`.
2. A scan user with the walkthrough admin credentials, `sham_session` registered as a session token,
   forced-user mode on: ZAP signs itself in and attaches the session cookie to every in-context request.
3. The known authenticated endpoints seeded into the site tree through the proxy (a JSON API has no links
   to crawl): `/me/notification-prefs`, `/auth/session`, `/dashboard`, `/notifications`, `/sites`,
   `/registers`, `/me/calendar-feed`, `/admin/web-push` (all 200 at seed time).
4. Spider-as-user, passive queue drained, then an active scan-as-user over the whole tree.

## Result

180 alerts, ALL Informational ("User Agent Fuzzer" header checks, x12 per URL). Zero High, Medium and Low
alerts on the authenticated active pass. Raw alerts: `2026-12-09-zap-authenticated-active-local.json`.

## Root cause of the earlier seeding failure

The daemon has no `httpSessions` `createSession` action (the correct one is `createEmptySession`), and even a
correctly seeded site session is not attached to forced-user requests: ZAP keeps per-user sessions that only a
configured authentication method fills. With `jsonBasedAuthentication` and a logged-out indicator (a logged-in
indicator matched only `/auth/session`, so every other response read as logged out and triggered constant
re-authentication), the scan traffic is fully authenticated (200s across the seeded tree).

## Caveats (unchanged from the baseline)

The crawlable surface is small (the seeded endpoints plus the sign-in path; SPA front end, no OpenAPI spec fed
to ZAP), the demo runs the Vite dev server (production headers are nginx's), and the demo is plain
http://localhost (production terminates TLS at nginx). The scan attacks GET endpoints without bodies; writes
are covered by the API test suite, not by this pass.
