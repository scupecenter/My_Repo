# Backup, restore and audit (customer guide 11)

> For the customer's system administrator. This guide is about your data on your installation:
> backing it up, restoring it, and proving what happened through the audit log. The backup of the
> code repository is a different thing and never restores your data.

## 1. The nightly backup

Every backup copy is prepared, activated and scheduled in Settings > Data > Backup: the
pg_dump destination (local disk, S3/MinIO or a private Drive folder), the pgBackRest
point-in-time backup with continuous WAL archiving (RPO 15 minutes, RTO 4 hours) and the
restic backup of the stored files. The screen shows the schedule, the retention and the
last successful backup; one scheduler runs every enabled copy at the chosen hour. No
server file is edited and no timer is enabled by an administrator.

Settings > Data > Sales readiness shows the same last successful backup plus the journal of
backup runs recorded for this installation: what kind (full or incremental), where it lives, its
size and its SHA-256 checksum, and whether it succeeded.

Saving the Backup screen prepares the server from those values (repositories, sealed
secrets, WAL archiving) and refuses the save with the real reason when preparation
fails. There is one last-successful-backup record behind the Backup page, the Sales
readiness status and the missing-backup alert, so the pages can never disagree. (The
data-reset safety check alone still requires the pgBackRest base-backup row, which the
application role cannot forge.)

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
2. A point-in-time restore runs from the recovery script `infra/backup/db-restore.sh`
   into a scratch cluster by the admin; it is a recovery operation, never an
   activation or scheduling door.
3. The request stays recorded in the journal with its status.

Rolling the code back is separate: `tools/install/rollback.sh` (with `--with-db` to restore the
database from the pre-update backup; the current database is renamed, never dropped). See guide 10.

## 4. Retention

- Point-in-time retention is 14 daily, 8 weekly and 12 monthly full backups; the pg_dump
  retention and the daily hour are chosen on the Backup screen, and the stored-files
  retention is 14 daily, 8 weekly and 12 monthly.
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
