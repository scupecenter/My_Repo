<!-- Installation names (service user, units, folders, settings file) are
derived by the installer from the system identifier; below, <system-slug>
stands for that derived name on this server. -->

# Workspace: runbook

This runbook covers the storage protection of uploaded files (owner answer Q134; ADR 0008, amendment 2026-11-02). Every command runs on the
PMIS server as root unless it says otherwise. Secrets are read from `/etc/<system-slug>/<system-slug>.env`; backup secrets are sealed in Settings > Backup and never shown. Never paste
them into a ticket or a chat.

Sections: 1 what is protected and how, 2 enable ClamAV, 3 backup target, 4 re-encrypt existing files, 5 key rotation, 6 restore drill,
7 scheduled jobs and logs, 8 database backup, 9 session context key rotation.

## 1. What is protected, and how

| Control | Where | Behaviour |
|---|---|---|
| Encryption at rest | every upload, blank form and zip export | AES-256-GCM, a random data key and nonce per object, streamed. The data key is wrapped with the master key `FILE_ENC_KEY`. The envelope (wrapped key, key id, nonce, tag, SHA-256 of the plaintext) is in the table `stored_object_meta`. |
| Virus scan | every upload (`put`), before anything is stored | clamd, INSTREAM. An infected file: 422 `file_rejected`, reason `malware`, nothing stored, a System Log row, a security alert `malware_upload` (High) for the System Admins. |
| Scanner down | `SCAN_FAILURE` | `fail_closed` (default): 503 `malware_scan_unavailable`, nothing stored. `fail_open`: stored, flagged `pending_rescan`, rescanned at 04:00. Both are logged. |
| Legacy files | objects with no envelope row | read as they are (plain). Use section 4 to encrypt them. |
| Zip expiry | `document_export_jobs.expires_at` | at 03:00 the stored object of an expired export is deleted, its envelope removed, and the row marked `purged_at`. The download answers 410 `export_expired`. |
| Backup | Settings > Backup | restic snapshot of the document store and log anchors at the screen hour, retention 14 daily / 8 weekly / 12 monthly, one copy in another building. |

Why restic for the backup: it encrypts the repository, deduplicates, and applies the retention policy in one command. rsync would copy the
files without encryption or history, and the retention would be a script of our own.

**The master key is the one thing that cannot be restored from the backup.** `FILE_ENC_KEY` lives in `<system-slug>.env`. Keep a copy in the
offline safe (sealed envelope, two people). The restic repository password (entered sealed in Settings > Backup) is kept there too. Without the master key
the backed-up stored files are unreadable, and the backups of the database alone do not help.

Object keys are random and never change; the API is the only way in; MinIO's bucket is private (installer). Object lock and MinIO server-side
encryption are set on the server, as ADR 0008 says (Q133), not by this installer.

## 2. Enable the ClamAV virus scan

The installer asks at the end of a run. To enable it later, or on a server where it was skipped:

```bash
sudo bash pmis/tools/install/install-clamav.sh
```

What it does: installs `clamav-daemon` and `clamav-freshclam`, enables both, gives the API user the `clamav` group (to read the socket),
writes `MALWARE_SCAN=clamd`, `CLAMD_SOCKET=/run/clamav/clamd.ctl` and `SCAN_FAILURE=fail_closed` to `<system-slug>.env`, and makes `<system-slug>-api`
start after `clamav-daemon`.

Checks:

```bash
sudo systemctl status clamav-daemon clamav-freshclam --no-pager
sudo journalctl -u clamav-freshclam -n 20 --no-pager     # signature update: "database updated" or "up-to-date"
```

The first signature download can take several minutes; until clamd has loaded the signatures, uploads answer 503 under `fail_closed`.
The EICAR test (upload the standard EICAR test string as a PDF-named text file through the document slot) must answer 422 `file_rejected`
with `reason: malware`, and the System Admins' inbox gets a `malware_upload` alert. Remove the test alert by acknowledging it in Logs > Security alerts (the acknowledgement keeps the record).

To run uploads without a scanner (only with the owner's decision, Q195): set `SCAN_FAILURE=fail_open` in `<system-slug>.env`, then
`sudo systemctl restart <system-slug>-api`. Files stored in that time are rescanned at 04:00; check them with
`sudo -u <system-slug> node /opt/<system-slug>/api/dist/documents/storage-cli.js rescan`.

## 3. Choose the backup target

The stored-files backup is prepared, activated and scheduled only in
Settings > Backup. Choose a repository in **another building** there:

- another disk or share mounted on this server: an absolute path, for example `/mnt/backup-b/gsdn-files`;
- another server by SFTP: `sftp:backup@other-building.example:/srv/gsdn-files`;
- S3/MinIO: `s3:https://host:port/bucket` with its access and secret keys on the same screen.

Enter the repository password there too (sealed, never shown again; keep
an offline copy in the safe the same day), test, enable, and use
**Back up now** for the first run. The repository is created on the first
run with that password. The one API scheduler then snapshots daily at the
screen hour with retention 14 daily / 8 weekly / 12 monthly. There is no
server file to edit and no timer.

**The integrity anchors travel with the files (Q257).** The same snapshot
copies the document store and `LOG_ANCHOR_DIR` (the installer writes
`/var/lib/<system-slug>/log-anchors`). These files hold the chain head hash of
every integrity check; with the copy off the server and the mail of each
head hash to the System Admins, the anchor exists in places the database
cannot rewrite.

## 4. Re-encrypt the files that were stored before this release

Files stored before migration 0048 are plain. Encrypt them once. The step is idempotent: a second run skips what is done.

```bash
# 1. a database backup first (pg_dump of the pmis database, kept off this server)
# 2. see how many files are still plain (writes nothing)
sudo -u <system-slug> node /opt/<system-slug>/api/dist/documents/storage-cli.js encrypt-legacy --dry-run
# 3. encrypt them (in place, one by one; a mismatch is reported and left as it is)
sudo -u <system-slug> node /opt/<system-slug>/api/dist/documents/storage-cli.js encrypt-legacy
# 4. verify every stored file decrypts to the recorded SHA-256 and size
sudo -u <system-slug> node /opt/<system-slug>/api/dist/documents/storage-cli.js verify
```

The command reads the environment of the API (`<system-slug>.env`) through the service unit. If you run it by hand, load the same variables first.
Step 3 prints `MISMATCH` for a file whose bytes differ from the SHA-256 recorded with the file; such a file is not touched. Investigate it
before anything else (it may have been changed on disk). Run `verify` at the end: `bad` must be 0.

If the command stops in the middle (power cut), run step 3 again: a file with an envelope is skipped. Run `verify`; a file that is reported
bad was caught in the one-second window between its envelope and its replacement: restore that file from the last backup (section 6) and
run step 3 again.

## 5. Key rotation (rewrap the data keys)

Rotation changes the master key. It rewraps the data keys only; the stored bytes are not rewritten.

1. Generate the new key: `openssl rand -hex 32`. Put the old key in the offline safe under its id.
2. Edit `/etc/<system-slug>/<system-slug>.env`: set `FILE_ENC_KEY_ID=k2` (a new id), `FILE_ENC_KEY=<new key>`, and
   `FILE_ENC_OLD_KEYS=k1:<old key>` (add older ids with commas). The installer keeps these lines on update.
3. `sudo systemctl restart <system-slug>-api`
4. Rewrap: `sudo -u <system-slug> node /opt/<system-slug>/api/dist/documents/storage-cli.js rewrap` (repeats in batches until nothing is left).
5. `verify` (section 4, step 4). When `verify` is clean, the old key may be removed from `FILE_ENC_OLD_KEYS` only after a new backup has
   been taken (the backups still hold data keys wrapped with the old key).

The data keys of an object are wrapped with the key whose id is recorded on its envelope; a key that is missing from `FILE_ENC_OLD_KEYS`
makes those files unreadable (they fail loudly, they are not silently lost).

## 6. Restore drill

Run it every quarter (owner-answers-2026-11-04.md: restore drill every quarter) on a second machine or a scratch directory, never on the live store. Write the
result in `infra/restore-drill.md` (a dated entry with the snapshot id, the counts and the verify result).

a. Restore the newest snapshot into an empty directory with the restore
   script, naming the repository from Settings > Backup and giving its
   password on standard input:

```bash
printf '%s\n' '<repository password>' | sudo bash /opt/<system-slug>/pmis/infra/backup/files-restore.sh \
  /mnt/backup-b/gsdn-files latest /var/restore/gsdn-files
```

The restored tree keeps the absolute path of the backed-up directory (restic stores paths), so the files are under
`/var/restore/gsdn-files/<STORAGE_DIR path>`. Note the path that printed. The integrity anchors are in the same
tree under `<LOG_ANCHOR_DIR path>` (`anchor-audit.jsonl`, `anchor-security.jsonl`): the last line of each must carry the head hash that the System
Admins received by mail for that check.

```bash
b. Restore the database from the dump taken the same day (a scratch database, never the live one)
c. Verify the restored files against the restored database, with the same FILE_ENC_KEY:
sudo -u <system-slug> env STORAGE_DIR=/var/restore/gsdn-files/<path> DATABASE_URL=<scratch url> FILE_ENC_KEY=<key> \
  FILE_ENC_KEY_ID=k1 node /opt/<system-slug>/api/dist/documents/storage-cli.js verify
```

Pass: `verify` prints `{"checked":N,"bad":0}` and the file count of the snapshot equals N plus the number of plain legacy files. Fail:
any `BAD` line. A failed drill is a reportable incident: raise it at the next PMIS status meeting.

Time the drill. The RTO is 4 hours in working hours (owner-answers-2026-11-04.md); the drill records the minutes for restore, database and verify.

## 7. Scheduled jobs and logs

| Job | When (business time zone) | Name in job_runs | What |
|---|---|---|---|
| Purge of expired zip exports | 03:00 | `storage_purge` | deletes the stored zip objects past `expires_at`, marks the rows purged |
| Malware rescan | 04:00 | `malware_rescan` | scans the files stored while clamd was down |
| Backup copies (screen hour) | Settings > Backup | `db_basebackup`, screen last runs | pg_dump, pgBackRest and restic copies run by the one API scheduler |

The API runs the first two when `JOBS_ENABLED` is on (the default outside tests). Their outcome is in Logs > Job runs; a failure is also in
the System Log. A malware detection is in Logs > Security alerts (rule `malware_upload`). The log of a refused upload is in the System Log
(source `storage`) and contains the storage key and the scanner's signature name, never the file.

Manual runs: `storage-cli.js purge-exports` and `storage-cli.js rescan` (same environment as the API).

## 8. Database backup (pgBackRest)

Owner answer Q196 (binding): base backups with continuous WAL (point-in-time recovery), encrypted,
off the server, one copy in another building, and a tested restore. Q198 covers the keys (8.4).
Preparation, activation and scheduling happen only in Settings > Backup.
The installer places the dormant tools (the `pgbackrest`/`restic`
packages, the root provisioning helper `infra/backup/backup-provision.py`
with its systemd path unit, and the base-backup scripts in
`/usr/local/lib/<system-slug>/`); saving the screen values prepares the server
through that helper. There is no backup sub-installer, no server file an
admin edits and no backup timer: the one API scheduler runs every enabled
copy at the screen hour and asks for the late check every 15 minutes.

### 8.1 What is protected, and how

| Item | Setting | Meaning |
|---|---|---|
| Data loss (RPO) | `archive_timeout = 5min`, `archive_command` = `pgbackrest archive-push` | WAL is archived at least every 5 minutes; the alert fires after 20 minutes without an archive. Data newer than the last archived segment is not recoverable. |
| Base backup | full backup daily at the screen hour to each daily repository (1 and 2) | A restore starts from the latest full backup before the target, then replays WAL. |
| Recovery time (RTO) | 4 hours in working hours | Timed in every drill (8.7). |
| Retention, daily | 14 full backups per daily repository (`repo-retention-full=14`) | pgBackRest expires older backups and their WAL. |
| Retention, weekly and monthly | 8 weekly (Sunday) and 12 monthly (day 1) copies, when repositories 3 and 4 are entered on the screen | Not in force until then (Q370). |
| Encryption | `aes-256-cbc` on every repository, one key per repository | Keys in `/etc/pgbackrest/conf.d/secret.conf`, created once by the helper and never shown (8.4). |
| Logical copy | `pg_dump -Fc` daily at the screen hour to the screen destination (local, S3/MinIO or Drive), screen retention | An extra copy for single objects and a second route. Not the point-in-time base. |
| Alert | the one API scheduler, every 15 minutes through the helper | System Log row, source `backup`, level error; repeated at most every 6 hours while it lasts; an info row when it clears. |

Why pgBackRest and not WAL-G: one tool for posix, SFTP and S3/MinIO repositories; each repository is encrypted by the tool; retention is per
repository; WAL goes to every repository and archiving continues when one is down; `check` and `info --output=json` serve monitoring.
Ubuntu 24.04 package, pgbackrest 2.50 (the version tested).

### 8.2 Prepare, or change the targets

In Settings > Backup, enable **Point-in-time backup** and enter
repository 1 (an absolute path on another disk of this server),
repository 2 (the copy in another building: `sftp:user@host:/path` or
`s3:https://host:port/bucket` with its keys on the same screen), and the
optional weekly and monthly copies. Every SFTP repository needs its own
host key fingerprint (SHA256:...) entered on the screen; without it the
save is refused, and the helper writes known_hosts only after the
scanned host key matches that repository's fingerprint. Test, then save
with a reason.

Saving prepares the server through the provisioning helper: it writes
`/etc/pgbackrest/` (configuration and cipher keys, created once and never
regenerated), sets `wal_level`, `archive_mode`, `archive_timeout` and
`archive_command` with `ALTER SYSTEM`, restarts PostgreSQL only when
`archive_mode` must change (connections drop for a few seconds), creates
or upgrades the stanza and runs `check`. The outcome, including an SFTP
repository's public key and host fingerprint, is shown back on the
screen: install that public key for the SFTP user on the other building,
then save again. Disabling the toggle turns WAL archiving off again
through the same helper (keys stay, so existing backups stay readable);
deleting the connection purges the server side as well: pgBackRest
configuration, secret file, SFTP private keys and known_hosts are
removed, and the stored-files SFTP identity with them.

### 8.3 Daily use

- Settings > Backup shows the schedule, the last runs and the preparation outcome.
- Logs > Job runs (`db_basebackup`); Logs > System log, source `backup`, for alerts.
- **Back up now** on the screen runs every enabled copy at once.
- Backups and WAL ranges, read-only: `sudo -u postgres pgbackrest --config=/etc/pgbackrest/pgbackrest.conf --config-include-path=/etc/pgbackrest/conf.d --stanza=<system-slug> info`.

### 8.4 Key custody (Q198)

Keep an offline copy of each file, in a sealed envelope or a two-person safe. Never in git, tickets, chats or support logs.

| File | Protects | Note |
|---|---|---|
| `/etc/pgbackrest/conf.d/secret.conf` | the cipher keys of every pgBackRest repository, and any S3 keys | Without them the backups cannot be read. Created once by the helper and never regenerated. |
| The restic repository password | the stored-files repository | Entered sealed in Settings > Backup; keep the offline copy from the day it is set. |

Rules: a copy in the offline safe on the day the screen is first saved; two named people (custodian and alternate, pending Q196/Q198); every use
written in the operations record; a vault or KMS for production later (owner decision pending). Test the offline copy in the drill (8.7).
A pgBackRest cipher key is not rotated in place: add a new repository with a new key, or keep the old key until its backups have expired.

### 8.5 Emergency point-in-time restore (into a scratch cluster, never the live one)

`db-restore.sh` and `files-restore.sh` are emergency recovery doors only:
they restore into a scratch target and never activate, prepare or
schedule a backup. Activation and scheduling happen only in
Settings > Backup, run by the one API scheduler.

`db-restore.sh` restores into a new directory, starts a scratch server on another port, runs an optional verification SQL file and stops
the server. It refuses port 5432 and the live port, the live data directory, and any non-empty target.

```bash
sudo install -d -o postgres -g postgres /var/restore
sudo -u postgres /usr/local/lib/<system-slug>/db-restore.sh \
  --pgdata /var/restore/pmis-pgdata --port 55433 \
  --target-time '2026-11-04 10:15:00+02' \
  --verify-sql /var/restore/verify.sql          # optional
# --keep-running leaves the scratch server up; stop it with:
sudo -u postgres /usr/lib/postgresql/16/bin/pg_ctl -D /var/restore/pmis-pgdata -m fast -w stop
```

Omit `--target-time` to recover to the end of the archived WAL. Pick the target from the operations record (the start of the incident, a
few minutes earlier). Restoring over the live database is a separate decision with the owner and the Project Manager; this runbook does not
do it. After any real cutover, take a fresh full backup at once (**Back up now** in Settings > Backup).

Points found in the test (keep them): the scratch server's `max_connections` and `max_worker_processes` must not be lower than the primary's,
or recovery refuses to start. The scratch configuration does not read the live `postgresql.conf` (its `external_pid_file` belongs to the live
server). The restored directory has no configuration files on Ubuntu, so the script writes its own.

### 8.6 Late-backup alert

The check runs every 15 minutes (the one API scheduler, through the helper) and writes a System Log row (source `backup`, level error) when:
archive_mode is off; no WAL was archived for 20 minutes; the last archive attempt failed; a daily repository has no full backup for
26 hours; the weekly copy is older than 8 days or the monthly copy older than 32 days; or pgBackRest reports a stanza status other
than 0. The row names the repository and the age. Response: read the PostgreSQL log
(`/var/log/postgresql/postgresql-16-main.log`), then `pgbackrest info`, fix the cause on the Backup screen, and **Back up now**.
From migration 0421 the same problem also raises the security alert `backup_late` (one per 6 hours): it appears in the bell of
the System Admins and is mailed to them by the alert settings. A failed background job raises `job_failed` the same way (one per job and day).

### 8.7 Restore drill (quarterly, and before go-live)

1. Choose a recent target (for example two hours ago) and a scratch directory, preferably on another machine.
2. Put the key files from the offline copy on the drill machine only, never back on the live server.
3. Run 8.5 with a `--verify-sql` file that counts rows in two or three key tables and reads the latest audit row. Time the whole run.
4. Restore the same day's pg_dump copy from the screen destination into a second scratch database and compare row counts.
5. Record the drill in `infra/restore-drill.md` (section "Database"). A pass needs matching rows at the target and a time within the RTO.
6. The screen restore drill (Settings > Backup) verifies an uploaded pg_dump archive in a scratch database; it supplements, and
   does not replace, this point-in-time drill.

Before the first production run, the test harness runs on a throw-away cluster, never the live one. It needs root and PostgreSQL 16, uses
cluster `pmisbk` on port 55440 and the scratch restore on port 55441:

```bash
sudo bash pmis/infra/backup/test-db-backup.sh
```

### 8.7a Automatic weekly restore tests and the monthly drill circuit

When the nightly `pg_dump` copy is set up (`DB_DUMP_RESTIC_REPOSITORY`), the installer places the dormant restore-test tools only; the weekly cadence is owned by Settings > Backup activation, whose in-system restore test runs weekly (no installer timers, no manual sub-installers).
`db-restore-test.sh` restores the newest `db-dump` snapshot into a scratch database `drill_*`, checks that the dump is not older than `BACKUP_LATE_HOURS`
(26), that migrations are recorded, that `users`, `groups` and `audit_log` exist and that the copy has no more migrations than the live database, then
drops the scratch database. It writes a job run `db_restore_test` (Logs > Job runs). A failure is a System Log error (source `backup`) and the
`backup_late` alert; a pass is an info row. It never touches the live database.
The stored files have the same: the files restore-test tool (placed dormant by the installer, scheduled weekly from Settings > Backup) runs `files-restore-test.sh` as the
service user: the newest restic snapshot must be at most 30 hours old (`FILES_BACKUP_LATE_HOURS`), `restic check --read-data-subset=5%` must pass, and up to
20 files spread over the snapshot are restored into a scratch folder and compared with the listed size (the folder is removed). It writes a job run
`files_restore_test`; a failed run raises the failed-job alert.
The monthly restore drill (`restore-drill.sh`) carries a circuit breaker and a dead letter: every failure parks the audit line in
`restore-drill.dead-letter` beside the drill log and counts in `restore-drill.state`; after 3 consecutive failures (`DRILL_CIRCUIT_THRESHOLD`) the
circuit opens for 7 days (`DRILL_CIRCUIT_OPEN_DAYS`) and scheduled runs fail fast without the heavy restore — still audited, alerted and exit 1, never
silent. Fix the backup chain, then probe with `DRILL_CIRCUIT_FORCE=1`; a pass closes the circuit, clears the dead letter and resets the count.

### 8.7b Optional encrypted copy in a private Drive folder (DRIVE-1)

Off by default. In Settings > Backup, choose the Drive destination and
enter the folder id, the service account email and its sealed private
key; test the real round trip, then enable. The one API scheduler sends
the daily pg_dump copy there with the screen retention, verifying size
and checksum after upload and pruning only this system's own files.
Share the folder with the service account only.

### 8.8 Owner checklist (Q196, Q198)

Placeholders only. The owner fills them in before production; the repository does not decide them.

- [ ] Database and operations owner in IT: `<OWNER NAME>`, `<OWNER CONTACT>`.
- [ ] Alternate: `<ALTERNATE NAME>`, `<ALTERNATE CONTACT>`.
- [ ] Repository 1 (another disk on this server): `<REPO 1 PATH>`.
- [ ] Repository 2 in another building: `<REPO 2 DESTINATION>`, and who installs its public key there.
- [ ] Weekly copy (8) and monthly copy (12): `<REPO 3 DESTINATION>`, `<REPO 4 DESTINATION>`, or drop them (Q370).
- [ ] Stored-files repository: `<RESTIC DESTINATION>`.
- [ ] Key custodian and alternate for the pgBackRest and restic keys: `<CUSTODIAN>`, `<ALTERNATE>`; custody medium; vault or KMS for production (Q198).
- [ ] RTO 4 hours in working hours and RPO 15 minutes confirmed (the 5-minute archive timeout is the working value).
- [ ] Date of the first full restore drill: `<DATE>`.

Known limits: weekly and monthly copies are not in force until repositories 3 and 4 are entered on the screen; the drill is
manual, not scheduled.

### 8.9 Other open items (files, from before)

- The objects are not written to a second building by the API; only the restic copy is. Q197 asks whether the MinIO bucket replication
  (ADR 0008 item 9) is set up by the network team.
- Object lock (governance mode) on the MinIO buckets is set on the server, not by the installer (Q133).

## 9. Session context key rotation (migration 0069, P1-DB-03)


The API signs the context of every database transaction with `PMIS_CONTEXT_KEY` (in `/etc/<system-slug>/<system-slug>.env`); the database holds the same key in
`pmis_context_keys` and verifies each signature. Several keys can exist at the same time: the API signs with one, the database verifies with every key
that has not expired. That lets you rotate without downtime. Rotate once a year, after anybody who could read `<system-slug>.env` leaves, and at once if the file

may have leaked. **Never print the key, paste it into a ticket or put it in a log.** All commands read it from a variable.

1. Make the new key and load it (`pmis` is the default database name; use the one you gave the installer). The old key keeps verifying for one hour, enough to restart the API:

       NEW=$(openssl rand -hex 32)
       printf "SELECT app_ctx_key_install('%s', interval '1 hour');\n" "$NEW" | sudo -u postgres psql -d pmis -qAt >/dev/null

2. Put the new key in `<system-slug>.env` and restart the API (the sed replaces the line without showing it):

       sudo sed -i "s/^PMIS_CONTEXT_KEY=.*/PMIS_CONTEXT_KEY=$NEW/" /etc/<system-slug>/<system-slug>.env
       sudo systemctl restart <system-slug>-api
       unset NEW

3. Check: sign in and open any list. A request fails with 500 and the System Log says "session context refused" if the two keys differ.
4. After a week, delete the expired key: `SELECT app_ctx_key_purge(interval '7 days');`.
5. If the key leaked: install a new one with `interval '0 seconds'` (the old one stops verifying at once; every request fails until the API restarts with the new
   one), then review the Audit Log and the security log for the period (the chains in Logs → Integrity).


A restore of the database from a backup made before the key existed has an empty `pmis_context_keys`: run `install-ubuntu.sh` again (it loads the key from
`<system-slug>.env`), or `app_ctx_key_install` by hand as in step 1 with the key from `<system-slug>.env`.

