# Encrypted copy of the database backup in a private Drive folder (screen activation, pinned-https)

Drive backup is activated only from Settings > Backup > Activation: the admin
enters the Drive folder id, the service-account email and its private key
(sealed, never returned), the schedule hour and the retention, tests the
destination with a real write/read/delete round trip, enables or disables it,
and deletes the connection from the same screen. The one API scheduler sends
the daily pg_dump copy to that folder with the screen retention; uploads run
in-system over pinned HTTPS (allowlisted Google hosts, DNS resolved once,
private addresses refused). There is no `curl`, no `DB_DRIVE_*` environment
variable, no server script, no key file and no timer. The weekly restore test
is likewise scheduled in-system from the same activation.

The former system-values switch and copy count (migration 8860) and their
upload script (`infra/backup/db-drive-upload.sh` env/curl path and its
stand-in test) are retired (999952, package 28, #841): the Backup page
derives the Drive state from the screen activation alone, where the
destination, its schedule and its retention live. Each run is recorded as
the screen backup last run, and the unified last-successful-backup record
(`backup_last_success()`) is shared by the Backup page, the sales-readiness
status and the missing-backup alert. The data-reset precondition still
requires the pgBackRest base-backup row, which the application role cannot
forge. Labels: "Backup, restore and Drive" /
"النسخ الاحتياطي والاستعادة وDrive" (off by default).
