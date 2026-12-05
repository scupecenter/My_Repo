# SET-DEEP-4: the background loop periods in Settings

Settings deep review item 4. Migration 1635 (mirror `db/sql/1250_loop_periods.sql`), contract 0.15.1635.

## Goal

Every background loop period that was a number in the code becomes adjustable: the server workers through the operational limits (Settings > Security >
Limits) and the dashboard TV wall through the interface settings (Settings > Screens > Interface). Every default is the number the code used before.

## Server loops: ten keys, group system, unit seconds

| Key | Default (s) | Service |
| --- | --- | --- |
| `jobs.text_index_seconds` | 300 | `documents/document-text.service.ts` |
| `jobs.export_schedules_seconds` | 3600 | `exports/export-schedules.service.ts` |
| `jobs.outbound_seconds` | 30 | `integrations/outbound.service.ts` |
| `jobs.notify_policy_seconds` | 3600 | `jobs/jobs.service.ts` |
| `jobs.alerts_seconds` | 300 | `logs/job-runs.service.ts` (alert rules, historical-waiver expiry, Daily Plan tick) |
| `jobs.purge_seconds` | 86400 | `logs/job-runs.service.ts` |
| `jobs.backup_check_seconds` | 21600 | `logs/job-runs.service.ts` |
| `jobs.mail_seconds` | 60 | `mail/mail.service.ts` |
| `jobs.push_seconds` | 30 | `push/push.service.ts` |
| `jobs.import_resume_seconds` | 120 | `templates/import-jobs.service.ts` |

Every loop goes through `startLoop` (`src/common/loop.ts`): a self-re-arming `setTimeout` that reads the limit at every arm, so a change applies on the
next tick through the 30-second ops-limits cache. The work stays fire-and-forget exactly like the `setInterval` it replaces, so overlap behaviour is
unchanged; the period is clamped to one second against a bad stored value. The one-off warm-up delays (import resume after a restart, the first purge
and backup check) stay fixed: they are start-up sequencing, not periods.

## Client loop: tv_seconds

The dashboard TV wall (`/dashboard?tv=1`) refreshed every 60 seconds in `Shell.tsx`. The refresh is now the setting `ui.features` polling section key
`tv_seconds` (default 60, 5 to 600 like the other polling keys), seeded and validated by the patched `ui_features_seed()` and
`ui_features_validate(jsonb)`, edited in Settings > Screens > Interface and read through `usePollMs().tv`. The sign-in background rotation was already
the setting `bg_interval_s` (0828); presence, menu counts and the Data hub badge were already the polling keys (0849).

## Kept in the code, and why

- The 30-second refresh of the ops-limits cache (`ops-limits.service.ts`): it would read its own period from the cache it refreshes, and a long value
  would stall every other limit. The mechanism, not a policy.
- The 1-second re-read of the maintenance flag during a data reset (`settings/maintenance.service.ts`): a request-path freshness budget while the
  database is locked, not a background loop.

## Out of scope

The transaction timeouts (SET-DEEP-5) and the webhook claim lease (SET-DEEP-10), their own rows.
