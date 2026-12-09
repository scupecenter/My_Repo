# S7: installation names (paths, services, install users)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Scope: installation paths, services, and install users. No database, grant, RLS or permission change.

## Names
Service user: `sham`. Minio user: `sham-minio`. Units: `sham-api`, `sham-minio`, `sham-db-*`, `sham-files-backup`. Folders: `/etc/sham`, `/var/lib/sham`, `/var/backups/sham`, `/usr/local/lib/sham`, `/opt/sham`, `/var/www/sham`, `/etc/ssl/sham`. Settings file: `/etc/sham/sham.env`. Default `STORAGE_DIR`: `/var/lib/sham/files`. Nginx site and limits file; certbot hook; nginx TLS session cache name `SHAMSSL` (installer heredoc); default the backup tool stanza for new installations `sham`; default database name for new installations `sham`.
Environment variables: `SHAM_DEMO`, `SHAM_SKIP_PRE_UPDATE_BACKUP`, `SHAM_UNATTENDED`, `SHAM_DB_PORT`, `SHAM_DB_NAME`. Installer-script local variable: `SHAM_DIR`. For compatibility with installations that predate these names, the installer (`legacy_env`) and `infra/backup/db-common.sh` also accept the legacy `an old-name env var`, `an old-name env var`, `an old-name env var`, `PMIS_DB_PORT`, `PMIS_DB_NAME`, and `PMIS_DIR` as fallback values when the corresponding `SHAM_*` variable is unset, and log a deprecation warning. The installer writes only `SHAM_*` names.

## Existing installations
Servers installed before this layout are brought forward in place by `tools/install/migrate-layout.sh`, called first by `update.sh` and `install-ubuntu.sh`: stops the services, updates the service user (`usermod -l`, home `/opt/sham`), relocates each folder to its current path (not a copy) and leaves a symlink at the former location for one release, updates the settings file to `/etc/sham/sham.env`, rewrites paths and `SHAM_DB_*` inside the settings, the backup tool and unit files, installs units under their current names (former units disabled and removed), moves the nginx site (restored if `nginx -t` fails) and the certbot hook, and restarts what was running. Idempotent; refuses when two real folders exist for the same location. The units that were running are started again on every exit path (a failed `nginx -t` included; the list is kept in `/etc/sham-layout.restart` so an interrupted run is finished by the next one).
Unchanged on an existing installation: the database name, and the the backup tool stanza of the server (changing a stanza needs a new stanza and a new full backup; to be done by a later step with the backup drill). The capacity sizer file format id stays `the old-name sizing format id` for compatibility, so saved scenario files and browser storage keys stay readable. The legacy `old-name` file names, `an old-name header` headers, display strings and history files are untouched by this spec.

## Verification
`tools/install/test-migrate-layout.sh` (fake root, 25 checks), `test-le-existing.sh`, `test-migration-glob.sh`, `test-rollback.sh`, `test-nginx-headers.sh`, `infra/backup/test-files-backup.sh`, `bash -n` on every changed script. Gates still open before a live rollout (not run here): fresh install in a container, dry run of the update on a copy of a live server (R-11), full backup before, `health-gate.sh` after, backup and restore drill after, `infra/backup/test-db-backup.sh` (needs the database with the backup tool).

## Done (verified 2026-12-09)

- the sham_* service, folder and environment names plus the legacy fallbacks (legacy_env) in install-ubuntu.sh
- tools/install/migrate-layout.sh
- test-migrate-layout.sh
- test-migration-glob.sh
