## 2026-12-07: Optional encrypted copy of the backup in a private Drive folder
**Added**
- A new "Backup copy on Drive" card in Settings > Data > System values: an "Send a backup copy to Drive" option (off by default) and the number of copies kept (from 1 to 60, default 7). The change needs the settings-edit permission with a reason and is recorded in audit.
- The server script `infra/backup/db-drive-upload.sh`: does nothing while the option is off. When enabled it verifies the backup and that the folder is private, then encrypts a copy and reads it back to confirm before sending, compares size and fingerprint after upload, and moves older copies to the Drive trash (recoverable, no permanent deletion) only after a successful upload. Details in `infra/RUNBOOK.md` section 8.7b.
- Migration 8860 adds two rows to the system-values catalogue only: no table, role, permission, grant or RLS change. It replaces no backup, and is not counted for data reset.
