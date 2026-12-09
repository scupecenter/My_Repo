# SET-DEEP-5: the transaction timeouts in Settings

Settings deep review item 5. Migration 1632 (mirror `db/sql/1247_tx_timeouts.sql`), contract 0.15.1632.

## Goal

Every transaction timeout that was a number in the code becomes an operational limit a System Admin can see and change in Settings > Security > Limits.
Every default is the number the code used before.

## Keys and their sites (every site, no partial rollout)

| Key | Default (s) | Sites |
| --- | --- | --- |
| `tx.query_seconds` | 30 | `db/tx.interceptor.ts` (every request transaction), `dashboard/dashboard.service.ts` (side read), `exports/export-schedules.service.ts` (due list), `exports/master-export.service.ts` (default of `inContext`), `settings/data-reset.service.ts` (side transactions) |
| `tx.jobs_seconds` | 60 | `jobs/jobs.service.ts` (the three scheduled steps), `exports/export-schedules.service.ts` (one unattended export run) |
| `tx.snapshot_seconds` | 120 | `jobs/jobs.service.ts` (weekly dashboard snapshot) |
| `tx.heavy_seconds` | 300 | `logs/job-runs.service.ts` (recorded-job wrapper), `logs/integrity.service.ts` (audit-log integrity, two runs) |
| `tx.data_reset_seconds` | 3600 | `settings/data-reset.service.ts` (the full data reset; replaces `RUN_TIMEOUT_MS`) |
| `exports.tx_seconds` | 600 | `documents/zip.service.ts`, `logs/logs.service.ts` (log export), `media/media-export.service.ts` |

Group `system` is new (the tx.* keys); `exports.tx_seconds` joins the group `exports`. Ranges: query 5-300, jobs 10-600, snapshot 30-1800,
heavy 60-3600, data reset 300-21600, exports 120-7200.

## Kept in the code, and why

- `maxWait` 10 seconds everywhere: the wait to GET a database connection from the pool. It is the connection-pool protocol of every transaction, not a
  policy; a wrong value stalls or fails every request at once.
- The 10-second best-effort probe of the master export (`master-export.service.ts`, failure swallowed): a quick existence check, not work.

## Shape

- Six keys in `ops_limits_catalogue()`, patched in place, anchored on the first key of the list, idempotent (the pattern of 0563, 0571 and 0531). The write
  door stays `admin_set_ops_limits`: System Admin only, a reason, a step-up, If-Match, audited `ops_limits_update`. No new table, door, grant or permission.
- The API reads the values through the 30-second ops-limits cache (`limit()` in `src/ops/ops-limits`), so a change applies within 30 seconds; an unreadable
  database keeps the last values. `logs/integrity.service.ts` imports it as `opsLimit` because one of its methods has a local `limit`.
- Settings page gains the group System; mocks and EN/AR labels follow the existing limit keys.

## Out of scope

Timeouts that are not database transactions (SMTP, ClamAV and the outbound webhooks are already installer configuration), and the loop periods of the
background workers (SET-DEEP-4).
