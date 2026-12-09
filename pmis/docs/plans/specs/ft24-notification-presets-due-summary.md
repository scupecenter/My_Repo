# FT-24: per-channel notification presets and a daily due-date summary

Status: built in PR #3149 (migration 4269, contract 0.15.4269). Both parts are off or "Default" until a person chooses, so nothing changes by itself.

## What it is
1. One preset per channel for each person: Inbox (bell), E-mail, Browser/desktop, Mobile. Presets: Default (every type on), Focused (what needs action: approvals, returned tasks, missing holders, SLA exceeded), Mentions only (only mandatory governed types; mentions and assignments are not governed types and always arrive), Custom (the person ticks the types), Off (everything optional off).
2. A daily due-date summary e-mail, opt-in per person: on or off, hour (0 to 23, system time zone Africa/Tripoli unless the person has a time zone saved), scope (assigned to me, or assigned plus the open tasks of sites I follow). One mail per person per day, only when something is overdue, due today or due tomorrow. A person who set digests to off gets none.

## Reuse (no duplicate mechanism)
- Inbox and E-mail presets write the resolved toggles into `notification_user_prefs.types`, the store `PUT /me/notification-prefs` already uses and the policy layer already reads. A mandatory type is never turned off. The administrator switch of personal settings is unchanged.
- Browser and Mobile presets are stored and returned for the clients to honour. The push worker is not changed.
- The summary uses the mail queue (`mail_send_to_user`, kind `due_date_summary`, dedup key per person and day) and `notif_digest_wanted`. It runs on the existing hourly policy tick. The scheduler registry row `due_date_summary` switches it off from Settings (a missing row means on, migration 1097).

## Database (migration 4269, mirror db/sql/4269_notification_presets_due_summary.sql)
- Tables: `notification_channel_presets`, `due_summary_settings`. ENABLE and FORCE RLS. Policies: `rls_select` (own row, or seeding) and `rls_seed_write` (seeding only). Writes only through SECURITY DEFINER functions.
- Functions (owner pmis_definer, REVOKE from PUBLIC, EXECUTE to pmis_definer): `notif_preset_codes`, `notif_channel_presets`, `notif_channel_preset_set`, `due_summary_settings_get`, `due_summary_settings_set`, `due_summary_due`. EXECUTE to pmis_app: the last five. `due_summary_due` refuses a signed-in person (job only) because it returns other people's tasks and addresses.
- pmis_app gets SELECT only on the two tables (INSERT, UPDATE, DELETE, TRUNCATE revoked). The same pattern as calendar_sync_apps and mail_inbound_drafts.
- No role, permission key or existing grant changes. Additive: `job_registry` row `due_date_summary`; `mail_kind_catalogue()` gains `due_date_summary` (patched in place, anchor checked, the 1070 pattern).

## API and screens
`GET/PUT /me/notification-presets`, `GET/PUT /me/due-summary` (If-Match). Profile > Notification presets and daily summary. English and Arabic, RTL.

## Tests
`apps/api/test/notification-presets-due-summary.test.ts` (API and SQL, run in CI; no local PostgreSQL), `apps/web/e2e/notification-presets.spec.ts` (EN and AR, run locally against the mock door).
