# Encrypted copy of the database backup in a private Drive folder

The Drive copy is activated only in Settings > Backup: the folder id, the
service account email and its sealed private key are entered there, tested
with a real write/read/delete round trip, and the one API scheduler sends
the daily pg_dump copy to that folder with the screen retention. There is
no server script, no key file and no timer.

Settings > Data > System values still carries the two legacy values
(`backup.drive_upload_enabled`, `backup.drive_keep_copies`, migration
8860) that the Backup page reports; the activation itself, its schedule
and its retention live on the Backup screen. Each run is recorded as the
screen backup last run, and the unified last-successful-backup record
(`backup_last_success()`) is shared by the Backup page, the
sales-readiness status and the missing-backup alert. The data-reset
precondition still requires the pgBackRest base-backup row, which the
application role cannot forge.
