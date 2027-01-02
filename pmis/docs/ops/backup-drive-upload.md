# Backup copy to Drive (screen activation, pinned-https)

Drive backup is activated only from Settings > Backup > Activation: the admin
enters the Drive folder id, the service-account email and its private key
(sealed, never returned), the schedule hour and the retention, tests the
destination with a real round trip, enables or disables it, and deletes the
connection from the same screen. Uploads run in-system over pinned HTTPS
(allowlisted Google hosts, DNS resolved once, private addresses refused);
there is no `curl`, no `DB_DRIVE_*` environment variable, no key file on the
server and no installer timer. The weekly restore test is likewise scheduled
in-system from the same activation.

The former `infra/backup/db-drive-upload.sh` env/curl path and its stand-in
test were removed (package 28, #841); the in-system Drive destination
replaces them. Labels: "Backup, restore and Drive" /
"النسخ الاحتياطي والاستعادة وDrive" (off by default).
