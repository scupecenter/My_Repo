# Report Center foundation (R1-1, wave 0) — delivery register, run snapshots, notification kinds, permission actions, audit events

- **Migration:** 10000 (prisma + `db/sql` mirror, kept identical). **Items:** #672 (report scheduling), #834 (report alerts), #852 (company-contacts notice). **Must-haves:** m-1, m-2, m-3, m-41, m-42, m-43.
- **Architecture (m-1, Path B, decision 1):** the foundation is rebuilt on the EXISTING export engine — scheduled export schedules (0251), the hourly unattended worker, the master export, the general alert-rules engine (0342) and the central notifications service. There is no parallel `reports/` module, no second scheduling engine and no second delivery log. PMO-09 (#3874) defines PMO reports and metrics; the centre consumes and delivers on the same export engine (one engine, decision 8).
- **Public link:** REFUSED (decision 2) — no public link is built anywhere in this PR. Signed embed is the default for executive sharing and lands in R1-9.

## What it builds

### Delivery register (m-2) — `report_deliveries` (0813)
Every report run is recorded: manual, scheduled, alert, contact-notice. Columns: `report_key`, `schedule_id` (the export schedule id — schedules live in the `master_export.schedules` setting, so no separate `report_schedules` table), `owner_id`, `run_kind`, `status` (`sent`/`failed`/`skipped`), `format`, `as_of`, `row_count`, `recipients` (at most 20), `error` (at most 300 characters), `snapshot_id`, `created_at`. The export engine writes through `report_delivery_record()` on every schedule run — success and failure alike — inside its own savepoint, so a failure to record is logged and swallowed and can never break the export run.

### Run snapshots (m-3, E5) — `report_run_snapshots`
As-of stamp + saved snapshot per run: the run spec (parts/regions/view source, filters, columns), `row_count`, `format`, `expires_at` (as-of + `snapshot_retention_days` from `reports.config`, default 90 days). The export file itself is the snapshot artifact. `report_delivery_purge()` deletes expired snapshots and deliveries older than `retention_days` (default 365), System Admin only, audited.

### Per-contact notice log — `report_delivery_contacts`
One row per company contact per delivery: company + contact + address **as they were at send time** (a snapshot, not a live reference), `status` (`pending`/`sent`/`failed`), `error`, `sent_at`. A failure of one contact never drops the rest. A `sent` row can only be recorded while the `reports.company_contacts` key is ON — while OFF the send door refuses, so there is nothing legitimate to log.

### Alert hit log — `report_alert_hits`
When checked, the checked value against its threshold, the operator, the channel (`in_app`/`email`/`both`), and who received it. Written through `report_alert_hit_record()` by the alert engine (R1-3).

### Settings (full settings, guarded doors)
- `reports.config` — `retention_days` 30–3650 (365), `snapshot_retention_days` 7–3650 (90), `default_format` pdf/xlsx/csv (pdf), `mail_language` ar/en/recipient (recipient), `row_limit` 100–5000 (5000), `hidden` (≤50 report keys), `formats` (role → csv/pdf/email only), `favourites` (per user, ≤100 keys), `default_recipients_per_team` (team → ≤20 user ids), `logo`, `header_en`/`header_ar` (≤120 chars). Read/write through `reports_config_json()` / `admin_set_reports_config()` — System Admin or full settings delegate + reason + step-up + If-Match + before/after audit (`reports_config_update`).
- `reports.company_contacts` — `enabled` **false by default**, `max_contacts_per_send` 1–20 (20), `require_contact_opt_in` true, `notify_sender_summary` true, `sender_identity` system/sender, `notice_template_ar`/`notice_template_en`. Templates are **machine-checked** by `reports_template_placeholders_ok()`: only `{report_name}`, `{as_of}`, `{sender_note}`, `{sender_name}` may appear, and `{report_name}` + `{as_of}` are required — a template with a figure in it can never be saved. Door: `reports_company_contacts_json()` / `admin_set_reports_company_contacts()`, same guards, audit `reports_company_contacts_update`.
- API: `GET/PUT /settings/reports-config`, `GET/PUT /settings/reports-company-contacts` (settings screens controller/service, `If-Match` ETags). The keys also appear in the settings registry (`settings_registry_json()` reads the `settings` table) with no extra work.

### Notification kinds (m-41)
Six kinds added to the closed central `KINDS` set and to `notif_catalogue()` (0145, patched in place): `report_schedule_failed` (schedule owner), `report_alert_hit` (owner + recipients), `report_share_created` (System Admins, oversight), `report_share_opened` (link maker), `report_contact_notice_failed` (owner/sender), `report_delivery_failed` (owner). Web titles mapped in `notificationTitle.ts` + `inbox.*` keys in `en.json`/`ar.json`.

### Permission actions (m-42)
The `reports` unit is no longer read-only: `view`, `export`, `schedule`, `share`, `alert`, `notify_contacts`, `configure`. Delegable rights in `RIGHT_GRANTS`: `reports.schedule`, `reports.share`, `reports.alert`, `reports.notify_contacts`, `reports.configure`. Scheduling is held by whoever may read the report (their own schedules only, re-checked at every run); sharing is a named grant, never every reader; alerts belong to the schedule owner; contact notices need the key ON; configure is the System Admin or a full settings delegate (the door checks it).

### Audit events (m-43)
`reports_config_update`, `reports_company_contacts_update`, `report_delivery_record`, `report_delivery_contact_record`, `report_alert_hit`, `report_delivery_purge` — all written with `log_audit_write()`. The four new entities map to the `reports` module in `logs.audit.entity_modules` (1085 pattern), so scoped History and Audit Log readers see them.

### Data-reset plan (m-2)
`report_deliveries`, `report_run_snapshots`, `report_delivery_contacts`, `report_alert_hits` are KEEP (patched in place, 1097 pattern).

### API
- `GET /exports/deliveries` (own deliveries, cursor pagination, `report_key`/`status` filters) and `GET /exports/deliveries/:id` (with per-contact rows) — `ReportDeliveriesService` in `src/exports/`, registered in `AppModule`.
- The schedule hook lives in `ExportSchedulesService` (`runDue` and the unattended pass): every run is recorded after `export_schedule_mark()`.

## What this PR deliberately does NOT build
Scheduling UI and recipient restriction (R1-3, m-13..m-24), the settings page / source index / library (R1-2, m-4..m-10), drill-down and layout (R1-4), the contact-notice send flow (R1-5, m-12/m-37..m-40), the intelligence domains (R1-6/R1-7), role visibility (R1-8), signed embed (R1-9), the public link (refused — never), AI features (R1-11). The record doors (`recordContact`, `recordAlertHit`) are provided for those PRs to call.

## Tests
`pmis/apps/api/test/report-center-foundation.test.ts`: config defaults + door guards (403/428/422/412/audit), template machine-check, a due schedule run landing in the register with its snapshot (owner-only visibility), the six kinds accepted by the closed set and listed, the five actions/rights, the KEEP plan, the record doors + purge. The migration itself was also applied twice (idempotent) and smoke-tested on a scratch PostgreSQL 16 with stubs + the real `notif_catalogue()` before upload; one real bug found and fixed there (a PL/pgSQL reserved word as a variable name).
