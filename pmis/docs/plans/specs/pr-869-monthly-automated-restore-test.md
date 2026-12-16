# S-12: monthly automated restore test

Spec note for the rebuild of #869 on main. It states what the change contains and adds no scope.

## What it does
- `infra/backup/restore-test.sh` restores the latest pgBackRest backup into a scratch cluster with `db-restore.sh`, then checks on the scratch database the row count of every user table and the audit and security hash chains (`log_chain_verify_slice`). It fails loudly on any break and never touches the live cluster (`db-restore.sh` refuses the live data directory and the live ports).
- `install-db-backup.sh` asks two questions (scratch directory and port) and installs a monthly systemd timer (day 2, 04:00). With either answer empty the test is skipped with a note.
- RUNBOOK 8.7 names the monthly test next to the quarterly drill (which stays manual); 8.8 lists the two questions and object lock for an `s3:` second repository in the owner checklist.

## Not in this change
No migration, no contract change, no new strings, no grant or permission change. The workflow file delta of #869 is not carried here.

## Tests
`restore-test.sh` runs by hand as in its header; the installer README documents the settings.
