# AUTO-ACT-SMTP-VAPID-JOBS (migration 9496, contract 0.15.9496)

Scope (master-list row, locked 17:03): build everything local-side. The go-live step is completed in section 5 (migration 12412): the credentials are entered in Settings and the channel activates at once.

## 1. The Jobs screen (`/admin/jobs`)

One screen for the job system, built only out of the existing configuration:

- **Scheduler**: the timers state (`JOBS_ENABLED`) and the four nightly hours (`jobs.hours`, 0.15.2772) with a run-now button per job (`POST /settings/schedules/run-now`, reason, audited). The hours themselves are edited on the owning screen (Settings > Data > Schedules), which the screen links to.
- **Scheduled jobs**: the named ticks of the scheduler loop (job_registry, FR-8 / 1097), switched on or off from the same panel the Job runs screen already had.
- **Mail (SMTP)**: the channel state and the queue counts of `GET /admin/mail/status` (0055), with the note that a test mail is one-shot (below).
- **Push**: the Web Push state and the Firebase/Supabase registration cards (below), linking to Settings > Alerts > Web push.

The screen is System-Admin-only in the navigation and reads through the same endpoints; it adds no door of its own.

## 2. A failed test mail is one-shot

`mail_mark` (patched in place, mirror `db/sql/202701021330_auto_act_smtp_vapid_jobs.sql`): the retry branch no longer applies to the kind `mail.test`. A failed test goes straight to `dead` with its error, like a permanent refusal.

Why: the API already sends a test inside its own request and marks a failure `rejected`. But when the request dies between `mail_claim` and `mail_mark`, the mail is left `sending`; the next drain claims it as an ordinary mail and a `failed` outcome then put it on the retry ladder (`mail.retry_minutes`, up to five steps): the "test job" kept retrying for hours in Mail delivery and in the jobs screens. A test checks the current settings; retrying it later against possibly changed settings proves nothing.

Every other kind keeps the back-off ladder unchanged. Covered by a test: a failed `mail.test` ends `dead` after one attempt while an ordinary failed mail of the same age is re-queued.

Also: the test subject is `[Sham EPM] Test mail / رسالة اختبار` (old name removed).

## 3. Push registration (VAPID + Firebase + Supabase)

Local-side registration of what Web Push delivery needs, each read from the environment, each off until its own set is complete, none of it stored or shown beyond its identity:

- **VAPID**: entered and switched on in Settings only (section 5); `VAPID_*` environment values are ignored (fail-closed, no fallback).
- **Firebase** (new): `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY`. Firebase Cloud Messaging is the push service behind the browsers; its Web Push certificate is the VAPID key pair.
- **Supabase** (new, the prerequisite registration): `SUPABASE_URL` / `SUPABASE_ANON_KEY`.

New `GET /admin/push-providers` (System Admin) answers `{ webpush: { enabled }, firebase: { registered, project_id }, supabase: { registered, url } }` — booleans and identities, never the keys. A malformed URL or client email fails the configuration at start-up; a half-set registration stays off without failing anything else.

Settings > Alerts > Web push shows the three registration cards; the text says plainly that the keys are entered on the server later and nothing is set from the screen.

## 4. Schema re-run

`apps/web/src/api/schema.d.ts` is regenerated from `contracts/openapi.yaml` (`gen:api`). The committed file had drifted behind the contract (missing descriptions of 9120 and others); the re-run closes that drift and adds `PushProvidersStatus` / `GET /admin/push-providers`.

## Rights and gates

- No new table, no new permission key, no role, no grant change. `GET /admin/push-providers` is System Admin in code, like `GET /admin/web-push`.
- Migration 9496 patches `mail_mark` only; the mirror `prisma/migrations/202701021330_auto_act_smtp_vapid_jobs/migration.sql` is byte-identical.
- The notification routing plan (where a notification actually goes) is open for the owner: `docs/plans/2026-12-09-notification-routing-plan.md`.

## 5. Activation from Settings (migration 12412, contract 0.15.12412)

The sealed transport settings of migration 12225 are the runtime source when switched on. The admin enters
the complete SMTP values (host, port, TLS mode, from, username, write-only password, certificate check) in
Settings > Alerts > Mail, or the VAPID public/private keys and subject in Settings > Alerts > Web push,
switches the channel on and saves: mail sends and browsers subscribe at once, with no server environment
file and no restart. The test mail and the push sender use the active settings; switching off or clearing
the secret fails closed (channel off) — there is no server-environment fallback, and SMTP_*/VAPID_*
environment values are ignored. `effective_enabled` is the stored switch and
`activation_gate` is `settings`. The secret stays sealed write-only (has_secret only) and is read inside the
server only, through the signed `notification_transport` job door; it never reaches a response or a log.
Google Maps paid features were already settings-only (migration 9635: write-only key, google_enabled
switch, geocoding test) and needed no change.
