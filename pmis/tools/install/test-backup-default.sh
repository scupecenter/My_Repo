#!/usr/bin/env bash
# Backup preparation, activation and scheduling live only in
# Settings > Backup (999952): the installer places dormant tools only
# (pgbackrest/restic packages, the root provisioning helper and its path
# unit). It must not read a backup choice, write a repository or key,
# turn on WAL archiving, or enable a backup timer, and the manual
# sub-installers must not exist.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "FAIL: $*"; exit 1; }
bash -n install-ubuntu.sh || fail "install-ubuntu.sh does not parse"
for needle in \
  'SHAM_BACKUP_FILES' 'SHAM_BACKUP_DB' 'backup_choice' \
  'BACKUP_ON' 'DBBACKUP_ON' \
  'install-file-backup.sh' 'install-db-backup.sh' \
  'archive_mode' 'stanza-create' 'restic init'; do
  if grep -q -- "$needle" install-ubuntu.sh; then
    fail "install-ubuntu.sh still carries backup activation/scheduling: $needle"
  fi
done
for gone in install-db-backup.sh install-file-backup.sh \
  ../../infra/backup/db-dump.sh ../../infra/backup/files-backup.sh \
  ../../infra/backup/db-drive-upload.sh \
  ../../infra/templates/files-backup.timer.tpl \
  ../../infra/templates/db-job.timer.tpl; do
  [[ ! -e $gone ]] || fail "manual backup door still exists: $gone"
done
grep -q 'backup-provision.py' install-ubuntu.sh \
  || fail "install-ubuntu.sh does not place the provisioning helper"
grep -q 'backup-provision.path' install-ubuntu.sh \
  || fail "install-ubuntu.sh does not place the provisioning path unit"
grep -q 'Settings > Backup' install-ubuntu.sh \
  || fail "install-ubuntu.sh does not point the admin at Settings > Backup"
python3 ../../infra/backup/test-backup-provision.py >/dev/null \
  || fail "backup-provision helper tests failed"
echo "backup-default: screen-only backup preparation, activation and scheduling"
