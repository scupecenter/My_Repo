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

## 2. Restore drills

A backup you never read back is a hope, not a backup. Record a restore drill for a backup in
Settings > Data > Sales readiness: the drill reads the backup back and records whether it
succeeded, without touching live data. Drill regularly; a drill that failed is a finding, not a
detail.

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
