# Backup, restore and audit (customer guide 11)

> For the customer's system administrator. This guide is about your data on your installation:
> backing it up, restoring it, and proving what happened through the audit log. The backup of the
> code repository is a different thing and never restores your data.

## 1. The nightly backup

Every night the server takes a full backup of the database (pgBackRest) with continuous WAL
archiving: RPO 15 minutes, RTO 4 hours. An encrypted copy in a private Drive folder is optional
and off by default. Settings > Data > Backup shows the schedule, the retention, the last
successful backup and the Drive provisioning; the schedule and the retention live on the server.

Settings > Data > Sales readiness shows the same last successful backup plus the journal of
backup runs recorded for this installation: what kind (full or incremental), where it lives, its
size and its SHA-256 checksum, and whether it succeeded. Record a run there after the server
scripts run, with a reason.

A backup can also be activated from Settings > Data > Backup itself (destination on local disk or
S3/MinIO with a sealed secret, daily hour, retention, a real destination test, enable/disable,
wipe, run now). Whichever way the last backup ran — the server scripts or the Settings activation
— there is one last-successful-backup record behind the Backup page, the Sales readiness status
and the missing-backup alert, so a successful Settings backup silences the alert exactly like a
server backup and the pages can never disagree. (The data-reset safety check alone still requires
the server-scripts backup, which the application itself cannot forge.)

## 2. Restore drills

A backup you never read back is a hope, not a backup. Record a restore drill for a backup in
Settings > Data > Sales readiness: the drill reads the backup back and records whether it
succeeded, without touching live data. Drill regularly; a drill that failed is a finding, not a
detail.

Settings > Data > Backup also runs the drill itself: upload a `pg_dump` custom-format archive,
test that it is readable, then run the drill with a reason and the `RESTORE` confirmation. The
archive is restored into an isolated scratch database, its tables are counted, and the scratch
database is dropped; the live database is never overwritten from Settings. Creating that scratch
database needs the PostgreSQL `CREATEDB` permission, which the installer grants to the application
role for exactly this drill (it can create and drop databases it owns, never the live one, and it
gains no right on live data). The backup test and the archive test both report whether that
permission is in place, read-only, before any drill runs; if it is missing, re-run the installer
update and the drill refuses cleanly until then. The drill covers the database archive; stored
files and their encryption envelopes are verified separately (`verify` in the storage maintenance
commands), not by this drill.

## 3. Restore

To restore:

1. In Settings > Data > Sales readiness, request the restore for the backup (a reason, and a
   fresh re-authentication). When `sales.backup.require_before_restore` is on (default), the
   request is refused unless a successful backup exists within the last 24 hours — so a restore
   never starts without a fresh backup to fall back to.
2. The restore itself runs from the server script `infra/backup/db-restore.sh` by the admin.
3. The request stays recorded in the journal with its status.

Rolling the code back is separate: `tools/install/rollback.sh` (with `--with-db` to restore the
database from the pre-update backup; the current database is renamed, never dropped). See guide 10.

## 4. Retention

- The server keeps the nightly full backups 14 days, weekly 8, monthly 12 (infra-only).
- Archiving and retention policies live in Settings > Data > Backup, one per domain
  (read notifications, finished mail, audit log): retention days with floors, archive
  before delete, a legal hold that stops every run, a dry-run test and a run now. Each
  policy can also run on a daily schedule chosen on the same screen; the system then
  runs it once a day at or after that hour with the same rules, and records the outcome
  as the policy last run. The audit domain is archive-only there and never deletes the
  live audit log. Everything is disabled by default.
- The journal rows in Settings > Data > Sales readiness are kept
  `sales.backup.retention_days` (default 365 days). Both settings are edited in Settings > Data >
  System values, group `sales`. The retention purge runs on the schedule job; until the job
  system is activated, the journal is kept as recorded.

## 5. Audit log: sealed exports

The audit log is append-only: rows are never updated or deleted, and a hash chain covers them.
Settings > Logs > Audit Log is the day-to-day view and CSV export. For handover to an auditor,
Settings > Data > Sales readiness offers the sealed export:

1. Choose a range (at most 31 days) and a format (JSON or CSV) and a reason. At most 5000 rows
   per export — export a longer period in parts.
2. The export returns the rows with a SHA-256 checksum and an export id. Download the rows as
   JSON or CSV.
3. Anyone can verify it: run Verify on the export id (with a reason). The system recomputes the
   checksum over the same rows and reports whether it matches. A mismatch must be investigated:
   the log is append-only, so its rows cannot change.

The seal is the periodic version of the same proof: Seal covers every audit row since the
previous seal, with its own checksum. The seal runs every `sales.audit.seal_interval_hours`
(default 24 hours) once the scheduled-job system is activated; until then, seal by hand from the
page. The export journal is kept `sales.audit.export_retention_days` (default 365 days).

No compliance claim is made in this guide: data-protection and load evidence are verification
items, not promises. What you can rely on is the append-only log, its hash chain, the sealed
export with a recomputable checksum, and the audit row behind every action above.
