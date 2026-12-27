# Encrypted copy of the database backup in a private Drive folder

The Drive copy is activated only in Settings > Backup: the folder id, the
service account email and its sealed private key are entered there, tested
with a real write/read/delete round trip, and the one API scheduler sends
the daily pg_dump copy to that folder with the screen retention. There is
no server script, no key file and no timer.

The former system-values switch and copy count (migration 8860) and
their upload script are retired (999952): the Backup page derives the
Drive state from the screen activation alone, where the destination,
its schedule and its retention live. Each run is recorded as the
screen backup last run, and the unified last-successful-backup record
(`backup_last_success()`) is shared by the Backup page, the
sales-readiness status and the missing-backup alert. The data-reset
precondition still requires the pgBackRest base-backup row, which the
application role cannot forge.
