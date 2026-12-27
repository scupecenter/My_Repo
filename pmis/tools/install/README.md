<!-- Installation names are derived by the installer from the system
identifier; below, <system-slug> stands for that derived name and
<PREFIX> for its environment-variable prefix. -->

# Telecom Site Delivery Workspace ALM installer (Ubuntu)

`install-ubuntu.sh` installs or upgrades the ALM platform (PMO governance, PMIS delivery, and operations and maintenance) on an Ubuntu 22.04 or 24.04 server. `update.sh` updates an
existing installation from a vendor-signed update package only — there is no plain `git pull` path and no opt-out —
then runs the installer again with every answer taken from the last run. Answers are kept in `/etc/<system-slug>/install.conf`
(no secrets); a pre-layout server whose answers are still in `/etc/gsdn-pmis/install.conf` is accepted and brought to
the current layout by the update, keeping its saved answers.

    sudo bash pmis/tools/install/install-ubuntu.sh   # first time, or to change an answer
    sudo <PREFIX>_UPDATE_PACKAGE=/path/to/signed-package bash pmis/tools/install/update.sh   # later updates, no questions

Docker instead of this installer: `infra/docker/README.md`. It reuses `lib-migrate.sh` (migrations), `lib-csp.sh` (security policy header) and the nginx template.

## HTTPS certificate (step 2 of 6)

The first question of the certificate step is the menu. Options 0 to 3 keep their numbers.

| Option | Meaning | Certificate files used by nginx |
|---|---|---|
| 0 | Keep the current certificate (only offered when one is already in use) | the files nginx uses now |
| 1 | Let's Encrypt: issue a new certificate (needs a public domain, port 80 reachable) | `/etc/letsencrypt/live/<name>/` (certbot webroot) |
| 2 | Your own certificate files (for example from your internal CA) | copied to `/etc/ssl/<system-slug>/` |
| 3 | Self-signed | `/etc/ssl/<system-slug>/` |
| 4 | A Let's Encrypt certificate already on this server, used in place | `/etc/letsencrypt/live/<name>/` (read where certbot keeps it, not copied) |

Use option 4 when another certificate on the server is renewed by certbot and ALM must follow its renewals.
Option 2 copies the files, so a renewal never reaches ALM.

### Option 4

1. The installer lists the names under `/etc/letsencrypt/live/` (`README` is ignored). Choose a number from the list or type a name.
2. It checks the certificate: `fullchain.pem` and `privkey.pem` exist, the private key matches, the certificate is not
   expired (`openssl x509 -checkend 0`), and it covers the server name. It shows the subject, the SAN and the expiry date.
   Nothing is changed if a check fails.
3. The server name (nginx `server_name`) defaults to the certificate name. Type another name only if the certificate covers it.
4. The renewal hook is installed so certbot reloads nginx after each renewal: `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx`
   (content: `#!/bin/sh` and `systemctl reload nginx`). It is idempotent. If that name already holds another hook, the installer
   writes `reload-nginx-<system-slug>` beside it and never overwrites a hook with other content. If both names are taken, it stops
   and asks you to add the reload line yourself.
5. The new nginx site is tested with `nginx -t` before nginx is reloaded. If the test fails, the previous site file is put back
   and nginx is not reloaded.

The choice is saved in `install.conf` (`PREV_TLS_MODE=le-existing`, `PREV_LE_NAME=<name>`). `update.sh` and a re-run keep it,
and option 0 keeps working with it. A site that already points into `/etc/letsencrypt/live/<name>/` is recognised as option 4
even before `install.conf` exists.

### Unattended run (option 4 or any other option)

Only the certificate question is skipped. Every other question is still asked.

    sudo env TLS_MODE=le-existing TLS_LE_NAME=pmis.example.ly bash pmis/tools/install/install-ubuntu.sh

`TLS_MODE` takes `0` to `4` or `le-existing`. `TLS_LE_NAME` is required for option 4. For `update.sh` the saved answers are used.

## Health gate

After the API restarts, the installer (and so `update.sh`) runs `health-gate.sh <api-port>`. It reads `GET /api/v1/health` and stops the install when the database, the
migrations (the level the installer recorded in the database setting `<system-slug>.migration_level` against the newest migration folder shipped) or the document storage is
not `ok`. Mail, jobs, integrity and the PDF engine are shown, not required. The same endpoint is for an outside monitor.

## File storage driver

The document storage driver is decided in Settings, not in the server environment: Settings > Data > Storage holds the S3-compatible store (MinIO on-prem) with a sealed secret, a connection test and activation; while it is off, files stay on the local disk (`STORAGE_DIR`, which must live outside any web root). Settings > Documents > Storage shows the effective driver and records governed change requests: file the target there, make the switch in Settings, mirror the store (`mc mirror <dir> <alias>/<bucket>` or the reverse), and a System Admin other than the requester marks the request applied.

## Backup (pg_dump, pgBackRest point-in-time, restic stored files)

Every backup copy is prepared, activated and scheduled only in
Settings > Backup: the pg_dump destination (local, S3/MinIO or Drive), the
pgBackRest point-in-time repositories (Q196: WAL archiving every 5 minutes,
RPO 15 minutes, encrypted repositories, weekly/monthly copies) and the
restic stored-files repository (Q134: retention 14 daily, 8 weekly,
12 monthly) are entered there with sealed secrets, tested there, and run
by the one API scheduler at the chosen hour. There is no backup
sub-installer, no server file an admin edits and no backup timer.

`install-ubuntu.sh` only places the dormant tools: the `pgbackrest` and
`restic` packages, the root provisioning helper
`infra/backup/backup-provision.py` with its systemd path unit (woken by
the API's request file, validating every request against an allow-list),
and the base-backup scripts the helper runs as postgres. Saving the
screen values prepares the server through that helper: repository
configuration and cipher keys (created once, never regenerated, never
shown), WAL archiving with a PostgreSQL restart only when `archive_mode`
must change, stanza creation and check. An SFTP repository's public key
and host fingerprint are shown back on the screen. Disabling or deleting
the screen configuration turns WAL archiving off again.

Restore stays a recovery operation: `infra/backup/db-restore.sh` (point in
time, scratch cluster only) and `infra/backup/files-restore.sh`
(repository from the screen, password on standard input, empty target).

After the first sign-in, work through `docs/ops/first-run-checklist.md` (what a new installation starts with and where to change it).

## Migration checksums

When the installer applies a migration it records the SHA-256 of that migration's SQL next to the name record
(`pmis_admin.migration_checksums`, beside `pmis_admin.migrations`; the application role cannot read either).
On every later run each recorded migration is re-hashed and compared with the shipped file, before anything new is
applied: a match passes quietly, a difference stops the install with both hashes and changes nothing, and a recorded
migration without a stored checksum gets one once, on the first run, with a log line (trust on first use). A migration
whose file is no longer shipped cannot be re-hashed and is skipped.

    sudo bash pmis/tools/install/verify-migration-checksums.sh   # verify-only: reports, writes nothing (exit 1 on a difference)

`test-migration-checksums.sh` covers the backfill, the match, the stop on a changed file, the skip of an unshipped
migration and the verify-only mode against a fixture; nothing is installed or applied:

    bash pmis/tools/install/test-migration-checksums.sh

## Tests

`test-le-existing.sh` runs the option 4 helpers against a fake `/etc/letsencrypt` tree made in a temporary directory:
valid, expired, mismatched key, empty directory, IP certificate, path-traversal name, the choice (interactive, unattended,
update) and the renewal hook (created, idempotent, foreign hooks left alone). It needs only `openssl`:

    bash pmis/tools/install/test-le-existing.sh

## Update safety: copy, rollback, restore drill

When the database already exists, the installer (and so `update.sh`) first runs `pre-update-backup.sh`: a `pg_dump` in `/var/backups/<system-slug>/pre-update`
(newest 3 kept, checked with `pg_restore -l`). If it fails the update stops before any change; `<PREFIX>_SKIP_PRE_UPDATE_BACKUP=1` skips it on purpose.
The previous API (`/opt/<system-slug>/api.old`) and web app (`/var/www/<system-slug>.old`) are kept next to the new ones.

    sudo bash pmis/tools/install/rollback.sh             # API and web app back to the previous release
    sudo bash pmis/tools/install/rollback.sh --with-db   # and the database from the newest pre-update dump (current one renamed, not dropped)
    sudo bash pmis/tools/install/restore-drill.sh        # restore the newest dump into a scratch database and check it

Without `--with-db` the database keeps the migrations the update applied. Settings, certificates and the document store are never touched.
`test-rollback.sh` covers the code swap with temporary folders.

CI checks the scripts with `bash -n` and `shellcheck --severity=error` ("Installer scripts (syntax and shellcheck)").

## Secret files

`<system-slug>.env` holds the generated keys (mode 640, root and the service user only); `install.conf` holds no secrets (mode 600).
`check-secrets.sh` verifies the modes, owners and key formats and fails when one drifted:

    sudo bash pmis/tools/install/check-secrets.sh

The installer prints the list of keys to copy offline at the end of a run, and [`../../docs/ops/key-rotation.md`](../../docs/ops/key-rotation.md)
describes how to rotate them.

## File permissions (protection item 3) — صلاحيات الملفات

Direct code install on the server, no package. The policy is fixed in the installer; there
is no setting that weakens it, and every install/update re-applies and then verifies it
(idempotent re-run). التثبيت مباشر على الخادم بلا حزمة، والسياسة ثابتة في المثبّت ولا يوجد
إعداد يضعفها، وكل تثبيت أو تحديث يعيد تطبيقها ثم يتحقق منها.

| Path | Owner:group | Mode | Who can write |
|---|---|---|---|
| `/opt/<system-slug>`, `/opt/<system-slug>/api` (+ `.old`) | `root:<system-slug>` | dirs 750, files 640, executables 750 | root only; the `<system-slug>` service account reads and executes |
| `/var/www/<system-slug>` (+ `.old`) | `root:www-data` | dirs 750, files 640, executables 750 | root only; nginx reads |
| `/usr/local/lib/<system-slug>` (backup script) | `root:<system-slug>` | 750 | root only |
| `/usr/local/bin/minio`, `mc` | `root:<system-slug>-minio` | 750 | root only |
| `/etc/<system-slug>` | `root:<system-slug>` | 750 | root only |
| `/etc/<system-slug>/<system-slug>.env` | `root:<system-slug>` | 640 | root only |
| `/etc/<system-slug>/minio.env` | `root:<system-slug>-minio` | 640 | root only |
| `/etc/<system-slug>/install.conf` | `root:root` | 600 | root only |
| `/etc/ssl/<system-slug>` / `fullchain.pem` / `privkey.pem` | `root:root` | 750 / 640 / 600 | root only |
| nginx site + `<system-slug>-limits.conf` | `root:root` | 640 | root only |
| Document store (`STORAGE_DIR`), log anchors (`LOG_ANCHOR_DIR`), MinIO data, backup provisioning requests | service account | 700 | the service account — the only writable places, named in the units' `ReadWritePaths` |

الكود ملك root وحساب الخدمة قراءة وتنفيذ فقط، والأسرار 600/640، والكتابة فقط في مجلدات
البيانات والسجلات والرفع. The systemd units (`<system-slug>-api`, `<system-slug>-minio`)
carry `UMask=0027`, `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`,
kernel/control-group/clock/hostname protection, `RestrictSUIDSGID`, an empty capability set
and `ReadOnlyPaths` for code and config; only the data/log/upload directories are in
`ReadWritePaths`. وحدات systemd مقوّاة بنفس السياسة.

### Retest steps (protection) — خطوات إعادة الاختبار

On a test server (or the isolated copy), after `sudo bash pmis/tools/install/update.sh`:

1. `bash pmis/tools/install/test-permissions.sh` — all checks pass (no root needed).
2. `sudo bash pmis/tools/install/check-secrets.sh` — modes, owners and unit hardening pass.
3. `stat -c '%a %U %G %n' /opt/<system-slug> /opt/<system-slug>/api /var/www/<system-slug> /etc/<system-slug> /etc/<system-slug>/<system-slug>.env /etc/<system-slug>/install.conf`
   gives `750 root <system-slug>`, `750 root <system-slug>`, `750 root www-data`, `750 root <system-slug>`, `640 root <system-slug>`, `600 root root`.
4. `sudo -u <system-slug> test -w /opt/<system-slug>/api/dist/main.js && echo WRITABLE || echo read-only` prints `read-only`;
   the same for `/var/www/<system-slug>/index.html` and `/etc/<system-slug>/<system-slug>.env`.
5. `sudo -u <system-slug> test -w "$STORAGE_DIR"` (value in `/etc/<system-slug>/<system-slug>.env`) succeeds — uploads still work;
   upload a document in the app and download it back.
6. `systemctl show <system-slug>-api -p ProtectSystem -p NoNewPrivileges -p UMask -p ReadWritePaths` shows
   `strict`, `yes`, `0027` and only the document store + log-anchor directories.
7. Run `sudo bash pmis/tools/install/update.sh` a second time: it completes, the API health
   gate passes, and steps 2–4 give the same results (idempotent).
8. Sign in, open the web app over HTTPS, and confirm the API and MinIO (when used) are up:
   `systemctl status <system-slug>-api <system-slug>-minio nginx`.

على خادم اختبار: شغّل الاختبارين في الخطوتين 1 و2، وتحقق من الأوضاع في 3، ومن أن حساب
الخدمة لا يكتب الكود في 4 ويكتب مجلد المستندات في 5، ومن تقوية systemd في 6، ثم أعد
التحديث مرة ثانية في 7 للتأكد من ثبات النتيجة، وافتح التطبيق في 8.

## Stored files: encryption, virus scan and backup (ADR 0008, Q134)

- `FILE_ENC_KEY` (the master key of the encrypted stored files) is generated on the first run and kept on every update, like `TOTP_ENC_KEY`.
  Keep a copy offline: without it the stored files cannot be read.
- **ClamAV virus scan** (on by default since owner answer Q195: installed without a question; `PMIS_VIRUS_SCAN=off` on the command line, or `MALWARE_SCAN=off` in `<system-slug>.env`, skips it; `install-clamav.sh` can also be run alone): installs `clamav-daemon` and
  `clamav-freshclam`, sets `MALWARE_SCAN=clamd` and `SCAN_FAILURE=fail_closed` in `<system-slug>.env`, and makes the API start after clamd.
- **Backup of the stored files** lives in Settings > Backup (above): the
  restic repository and its sealed password are entered there, the document
  store and the log anchors are snapshotted daily at the screen hour, and
  retention is 14 daily, 8 weekly, 12 monthly.

The steps and the commands of the owner after an update are in `infra/RUNBOOK.md` (sections 2 to 6).

## Session context key (migration 0069, ADR 0003 section 6, P1-DB-03)


- `PMIS_CONTEXT_KEY` (32 random bytes as 64 hex characters) is generated on the first run, written to `/etc/<system-slug>/<system-slug>.env` (readable by root and the
  service user only) and **loaded into the database** (`pmis_context_keys`, readable only by `pmis_definer`) with `app_ctx_key_install`. The API signs the
  context of every transaction with it; the database verifies the signature, so SQL that runs as the application role without the key cannot name another user,

  service user only) and **loaded into the database** (`pmis_context_keys`, readable only by `pmis_definer`) with `app_ctx_key_install`. The API signs the
  widen its regions or claim a step-up.
- **An update keeps the key** and loads it again (the call is idempotent, so a database restored from a backup gets it back). The installer never prints
  it and never writes it to a log; it reaches `psql` on standard input only.
- Without the key in `<system-slug>.env` the API refuses to start. If the table is empty (a restore from a backup that predates the key), run the installer again.
- Rotation is in `infra/RUNBOOK.md` section 9. Keep an offline copy of `<system-slug>.env` like the other keys.

## Outbound mail and the integrity anchors (migration 0055, Q167, Q171)

ALM mails the security alerts to every active System Admin (and, later, the notification kinds listed in the setting `mail.notification_kinds`).
The SMTP settings live only in `/etc/<system-slug>/<system-slug>.env`. A first install writes them empty; **every update keeps them as they are**. With
`SMTP_HOST` empty, mail is off: nothing leaves the server and the System Log records what would have been sent (kind, masked address, subject;
never the body).

| Setting | Meaning | Example |
|---|---|---|
| `SMTP_HOST` | The internal relay (empty = mail off) | `smtp.<system-slug>.local` |
| `SMTP_PORT` | 587 for STARTTLS, 465 for implicit TLS, 25 for a relay without TLS | `587` |
| `SMTP_TLS` | `starttls` (required: a relay that does not offer it is refused, never downgraded), `tls` (port 465) or `none` | `starttls` |
| `SMTP_USER`, `SMTP_PASS` | The account the relay wants, both or neither. Never logged, never shown on screen | `pmis-relay` |
| `SMTP_FROM` | The sender, an address or `Name <address>` | `ALM <pmis@example.invalid>` |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` (default) checks the relay certificate; `false` only for a test relay | `true` |
| `SMTP_CA_FILE` | The internal CA certificate when the relay uses one (readable by the service user) | `/etc/<system-slug>/relay-ca.pem` |
| `SMTP_ALLOW_PLAIN_AUTH` | `true` allows a password over `SMTP_TLS=none` (a relay on the same host only) | (empty) |
| `SMTP_TIMEOUT_MS`, `SMTP_HELO_NAME` | Optional: time-out per step (15000) and the EHLO name | `pmis.<system-slug>.local` |
| `APP_BASE_URL` | Base of the links in mails; empty = `APP_URL` | `https://pmis.<system-slug>.local` |
| `LOG_ANCHOR_DIR` | Where the nightly integrity check appends the chain heads (written by the installer: `/var/lib/<system-slug>/log-anchors`) | |

After filling them: `sudo systemctl restart <system-slug>-api`, then **Logs → Mail delivery → Send a test mail to me**. The channel reads
"Verified" only after a test mail went out with the current settings. A failed mail is retried after 1, 5, 15, 60 and 240 minutes (setting
`mail.retry_minutes`), then given up; the System Admins are told in-app and `GET /api/v1/health` reports `mail: failing` for an external monitor.

The files in `LOG_ANCHOR_DIR` are the reference that shows a rewrite of the whole Audit Log or security log chain by someone with database
superuser rights (technical decision Q257, 2026-11-04). They are kept in two places the database cannot rewrite:

- **The stored-files backup copies `LOG_ANCHOR_DIR`** in the same restic
  snapshot as the stored files, when it is enabled in Settings > Backup.
  **Without it nothing copies them off the server**: enable it there.
- **Every finished integrity check mails the chain head hash** to the System Admins (the P9 mail outbox, a mandatory system mail, outbox kind
  `integrity_head`; two mails a night per admin, one per chain). Keep these mails: the hash in the mail is the last line of the anchor file for
  that run.

The mail bodies in the outbox are kept 30 days (`mail.retention_days`, default 30 since migration 0067; it was 90). A value saved by a person is not changed.

### Mail kinds at go-live (`mail.notification_kinds`, Q250)

Security alerts are mailed to the System Admins by their own rule. Every other notification is in-app only while the setting
`mail.notification_kinds` is empty, which is the development default and stays so. **At go-live** set it to the kinds that ask a person to act:
an approval waiting for them, and an item returned to them with a note. These are the codes the system writes today:

| Kind | What the person is asked |
|---|---|
| `task_assigned` | A task is waiting for your approval (L2), or is ready for you to start |
| `register_assigned` | A register record waits for you (the next level opened) |
| `snag_review` | Photos of a snag fix wait for your approval (L2) |
| `task_rejected` | A task was returned to you with a note |
| `register_rejected` | A register record was returned to you with a note |
| `snag_rejected` | A snag fix was returned to you with a note |

Everything else stays in-app (`no_eligible_holder`, `mention`, `followed_change`, `levels_converted`, `permit_transferred`, `snag_raised`, `snag_closed`,
and so on). `task_returned` and `approval_due` are in the contract's list of kinds but nothing writes them yet; add them only when a later release does.
**Set it in the screen (since contract 0.14.2, migration 0072, Q441):** a System Admin opens Settings, Mail kinds, presses "Add the six recommended kinds", saves with a reason
and a fresh password check. The change is audited (`mail_notification_kinds_update`). The list offers only the kinds the system writes, and refuses the kinds reserved for
security (`security_*`, `integrity_*`, `audit_integrity_*`, `break_glass_*`, `retention_*`). A direct update of the setting is refused by the database for everybody but the
database owner, so the SQL below is the fallback for a server whose application is not yet running:

```bash
sudo -u postgres psql pmis -c "UPDATE settings SET value = '[\"task_assigned\", \"register_assigned\", \"snag_review\", \"task_rejected\", \"register_rejected\", \"snag_rejected\"]'::jsonb, updated_at = now() WHERE key = 'mail.notification_kinds';"
```

The mails need SMTP (above); with `SMTP_HOST` empty they are only logged. The recipient limit per hour (`mail.cap_per_recipient_per_hour`, 30) still applies
to these kinds, so a person with many waiting items gets the first 30 mails in an hour and the rest stay in-app.

## Map tiles (optional)

`install-map-tiles.sh` builds the road map tiles of the site map on this server from free OpenStreetMap data (zoom 5 to 11, about 100 MB, run once). See `docs/ops/map-tiles.md`.

## Other scripts in this folder

- `reset-two-factor.sh <email>`: run as root on the server when the only System Admin lost the authenticator and no other admin can reset it in Users & Roles (ADR 0014). It resets the user's two-factor so the user enrols again, or switches it off.
- `test-map-tiles.sh`: checks of `install-map-tiles.sh` that need no root and no network (tile counts and the dry run).
- `test-migration-glob.sh`: regression check that every loop of the installer takes every numeric migration folder, not only those that start with 0.
- `test-permissions.sh`: protection item 3 checks (code read-only for the service account, secrets 600/640, systemd hardening), no root needed.
- `test-nginx-headers.sh`: checks that the HTTPS server and every location of the generated nginx site carry the four security headers.

## Installation layout (S7)
The installation uses: service user `<system-slug>`, services `<system-slug>-api` and `<system-slug>-minio`, the `<system-slug>-backup-provision` path unit, folders
`/etc/<system-slug>`, `/var/lib/<system-slug>`, `/var/backups/<system-slug>`, `/usr/local/lib/<system-slug>`, `/opt/<system-slug>`, `/var/www/<system-slug>`, `/etc/ssl/<system-slug>`, settings file `/etc/<system-slug>/<system-slug>.env`,
nginx site `<system-slug>`. The environment variables are `<PREFIX>_DEMO`, `<PREFIX>_SKIP_PRE_UPDATE_BACKUP`, `<PREFIX>_UNATTENDED`, `<PREFIX>_DB_PORT`, `<PREFIX>_DB_NAME`.
- `update.sh` and `install-ubuntu.sh` run `migrate-layout.sh` first. It stops the services, updates the users, relocates (does not copy) every folder to its current path, updates the settings file to `<system-slug>.env`, writes the units again, moves the nginx site and the certbot hook, and restarts what was running. A link is left at each relocated path for this release only. A second run changes nothing; a server with two real folders for the same location is refused before any change.
- The database name of an existing installation is kept (`install.conf`); only a new installation proposes `<system-slug>`.
- The pgBackRest stanza of an existing server keeps its name (changing a stanza needs a new full backup). New installations use the stanza `<system-slug>`.
- The variables `GSDN_DEMO`, `GSDN_SKIP_PRE_UPDATE_BACKUP`, `GSDN_UNATTENDED`, `PMIS_DB_PORT` and `PMIS_DB_NAME` are also accepted as fallback when the corresponding `<PREFIX>_*` variable is not set, with a warning. The installer writes only `<PREFIX>_*` names.
- Test of the layout update on a fake root (no root needed): `tools/install/test-migrate-layout.sh`.
- Before updating a live server: full backup first (the installer already takes the pre-update database copy), then run the update on a copy of the server
  (dry run), then `health-gate.sh` and a backup and restore drill after the real update.

## Sales readiness (PMO bundle J-5)

The installation is recorded in the database (`installation`: the installed version;
`installer_runs`: the journal of upgrades and rollbacks), visible in Settings > Data > Sales
readiness. After an upgrade (`update.sh`) or a rollback (`rollback.sh`, with `--with-db` for the
database), record the run on that page (kind, from/to version, status, the pre-update backup
reference, a reason). A successful recorded upgrade moves the installed version forward; a
successful recorded rollback moves it back. The full operator procedure is
`docs/ops/install-upgrade-rollback.md`; the customer guides are
`docs/customer/10-installation-and-setup.md`, `11-backup-restore-and-audit.md` and
`12-support-sla-and-training.md`. The API never runs an upgrade or a rollback itself.

## Signed update packages

`verify-update-package.sh` verifies a vendor-signed update package (Ed25519 manifest signature, artifact SHA-256, key fingerprint, version guards, and the exact commit the package installs) against `trusted-update-key.pub`, the only trust root. It needs `openssl` and `python3` (one strict manifest parser; duplicate, unknown or non-string manifest fields are refused). The key, manifest and signature are each read once into a private snapshot and every check runs on that snapshot, so swapping a file mid-check cannot change what was verified; `update.sh` installs exactly the commit the verifier hands back after all checks pass and never re-reads the manifest itself.

`update.sh` always requires a verified package (`<PREFIX>_UPDATE_PACKAGE=<dir>`): there is no unsigned or plain-pull path and no opt-out. `<PREFIX>_REQUIRE_SIGNED_UPDATES=0`, `<PREFIX>_TRUSTED_UPDATE_KEY` and `<PREFIX>_VERIFY_TEST_MODE` in the environment are refused outright — nothing in the environment can disable verification or replace the trust root. While `trusted-update-key.pub` is still the release placeholder, every update is refused (fail-closed) until release packaging embeds the real vendor public key. The verifier's explicit test mode (`<PREFIX>_VERIFY_TEST_MODE=1` with `--test-public-key`, used by the tests with throwaway keys) is marked `TEST MODE — NOT FOR INSTALL`, cannot produce a verified commit, and `update.sh` refuses to run while it is set, so a test verification can never reach an install.

Vendor-side key generation and signing live in `pmis/tools/vendor/` and must never run on a client server: `generate-update-key.sh` refuses a `--key-name` containing any path component and never overwrites an existing key; `sign-update-package.sh` refuses to copy private-key material into a package or to overwrite anything in the package directory; `sign-license.mjs` creates `--out` exclusively and refuses to overwrite the private key or any existing file. Tests: `bash pmis/tools/install/test-verify-update-package.sh`.
