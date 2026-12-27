# Points 23-26 and 33-35 — activation completion

One contract for every connector in scope: settings screen, sealed secret
(never shown), real connection test in the provider protocol, enable /
disable / delete from the screen, health screen, full audit. Data or keys
that a customer IT department supplies later are entered on the screen and
activation is immediate; nothing needs a server environment edit or code.

## 23 Push / Web Push
- Existing: sealed VAPID store (12225), sender job, subscription counts,
  people count and last-alert on Settings > Web push, own-browser subscribe.
- Added: server-side VAPID generation at first activation
  (`generate_vapid` in the stored config; `src/common/vapid-keys.ts`). The
  private half is sealed write-only exactly like a typed secret.
- Completed (99968): subscription management on the same screen — masked
  list (person, endpoint host, browser, last push, failures), test push to
  the admin's own browsers or one chosen subscription, audited remove with
  a reason. Endpoint and keys never leave the server.

## 24 Email SMTP / API
- Existing: SMTP client, sealed SMTP settings screen, test mail, outbox with
  retry, health word.
- Added: Resend, SendGrid and Mailgun providers in the same sealed store and
  the same settings screen (`provider`, `from_name`, `api_domain`); the test
  mail and every queued mail use the chosen provider protocol
  (`src/mail/mail-api.ts` (the one provider module; union with main kept main's attachments and official-host door)). Permanent 4xx (except 429) rejects, 429/5xx/
  network retries through the existing outbox back-off and dead-letter.

## 25 Calendar sync Google / Outlook
- Existing: internal calendar engine and feed.
- Added: two-way sync engine (`src/calendar/calendar-sync.ts`) — canonical
  event mapping to/from Google Calendar and Microsoft Graph, direction gates
  (two-way / to-external / from-external), conflict rules (newer stamp wins,
  delete tombstone wins over an older edit, equal stamps keep internal),
  delta/sync-token list URLs and OAuth refresh-token exchange for automatic
  renewal.
- Completed (migration 999672): kinds `google_calendar` and
  `outlook_calendar` on the external-integrations framework, off by default.
  A System Admin links the Google/Microsoft account from Settings (OAuth
  authorization-code flow, single-use hashed state, refresh token sealed in
  the secret envelope and renewed automatically), picks calendars from the
  provider list, sets direction, interval, sync window and event cap, tests
  the connection in the provider protocol and enables it. The wired service
  (`src/calendar/calendar-sync.service.ts`) runs the same two-way pass
  manually (with dry-run preview) and on the scheduled `calendar_sync` job
  between Connect meetings and every selected calendar; links, runs and
  OAuth states are guarded, forced-RLS, data-reset KEEP. No server setup and
  no extra code after activation.

## 26 Background jobs / automation
- Existing carriers: durable SKIP LOCKED engine (#4282), four-loop activation
  guard (#4283), approval escalation (#4289).
- Added: job monitor read model (`src/jobs/job-monitor.ts`) — counts by
  state, oldest queued age, failure rate, per-loop health for
  sales_readiness / ext_sync / jira_sync / approval_escalation, retry
  back-off with deterministic jitter, dead-letter replay eligibility and
  circuit state derivation for the monitoring screen and its controls.
- Completed (99968): the monitor is wired — `GET/PUT/POST
  /settings/job-monitor` over job_runs (24h outcomes, running now, per-code
  health, the four loops) with operator controls (automation switch,
  concurrency ceiling, retry base/attempt ceiling, job_runs retention
  applied by the daily log_purge) and bulk retry of dead mail / replay of
  dead automation events through the existing carriers, shown on Logs >
  Job runs above the scheduler registry.

## 33 Foundation
- Existing on main: secret vault (9991), generic connection test, circuit
  breaker + dead-letter (99994), integration framework screen with test /
  rotate / clear-secret / disable / delete / OAuth / circuit.
- Added: connector templates for every connector in scope and the smoke-test
  gate (`src/integrations/framework/connector-templates.ts`): enabling is
  refused until the connection test passed with the stored credential, the
  required scopes are granted and the webhook subscription is registered;
  secrets expiring within 14 days warn.

## 34 Internal decision automation
- Carriers in flight, not duplicated here: committees/decisions unification
  behind steering_* (#4270), approval escalation (#4289), AI cost cap and Ask
  gates (#4301, one Ask door #4089).

## 35 Heartbeat and restore
- Existing: public `/health` (words only) for external monitors, backup and
  restore scripts and drill.
- Added: outbound dead-man's-switch heartbeat rules and weekly restore-test
  schedule/alerts (`src/health/heartbeat.ts`): ping due, silence beyond
  interval + grace alerts, restore test due weekly and alerts on failure or
  twice-overdue. Ping URL, interval and switches are settings data.

## Acceptance proof (Cold Start / Live Test Connection / Round-Trip)
- Closed registry of all 29 connectors (`src/integrations/framework/connector-acceptance.ts`):
  the 13 external kinds, the generic framework connection, mail SMTP/Resend/SendGrid/Mailgun,
  Web Push, WhatsApp/SMS/Telegram/custom channels, outbound webhooks, inbound sources, AI,
  Google Maps, GitHub, email-in, the external-monitor heartbeat and Report Center external sources.
- Per connector: the Settings screen, the IT-supplied data (screen only, sealed secret, no
  server environment, no code), the cold-start step, the recorded Live Test Connection
  endpoint/action, and one round-trip operation with cleanup.
- Runner `tools/acceptance/connector-acceptance.mjs` signs the admin in interactively, calls
  the same recorded test endpoints the screens call, attests screen-only steps with --record,
  and appends evidence JSON. The verdict is fail-closed: missing, failed, out-of-order or
  stale (30 days) evidence blocks acceptance and names every blocker; runbook
  `docs/ops/connector-acceptance.md`. Tests `connector-acceptance.test.ts` prove registry
  completeness against EXT_KINDS, mail providers, channels and connector templates.
