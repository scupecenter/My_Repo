# Optional encrypted copy of the database backup in a private Drive folder (DRIVE-1)

Migration 8860 (mirror `db/sql/8860_backup_drive_values.sql`, contract 0.15.8860). Off by default. The server runbook is `infra/RUNBOOK.md`, section 8.7b.

## What it adds

- Settings > Data > System values has a new card, "Backup copy to Drive", with two values:
  - `backup.drive_upload_enabled`: off by default. With it off, the script does nothing.
  - `backup.drive_keep_copies`: 1 to 60, default 7.
- `infra/backup/db-drive-upload.sh` (run as postgres after the nightly backup) and its stand-in test `infra/backup/test-db-drive-upload.sh`.
- The migration adds two rows to `system_values_catalogue()` and nothing else: no table, no RLS change, no role, no permission key, no grant. A change of the setting goes through the existing guarded writer
  (admin.settings edit for all regions, a reason, If-Match, one audit row).

## What the script checks before it sends anything

1. The setting is on, and the server has the folder id, the service account key file and the age identity file (both files mode 600).
2. The repository check finds no error, and the System Log holds a successful backup inside the backup window.
3. The Drive folder is a folder, is not in the bin and is shared with nobody except the service account and its owner (no "anyone", domain, group or other user). The script also refuses a folder inside a shared drive and a folder whose permission list it cannot read (it then cannot prove the folder is private); give the service account edit access to a folder of its own.
4. The copy is encrypted with age (authenticated) and read back (listed with pg_restore) before it leaves the server.
5. After the upload, the size and the checksum of the stored file equal the local file.

Older copies are moved to the Drive bin (reversible, never deleted for good) only after step 5, and only files the script marked itself. Each run records one job row and one System Log row (source `backup_drive`); that row never counts as a backup for the data reset.

## Applies / does not apply

- Applies: the two settings, the server script, the runbook section, the test.
- Does not apply: any change to the backup itself, the data reset, roles, grants, RLS, permissions or deployment. Nothing is sent until an admin turns the setting on and the server is configured.
