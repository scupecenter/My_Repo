#!/usr/bin/env bash
# Backup activation and scheduling live only in Settings > Backup (package
# 28): this script must not read a backup environment choice, record one,
# run a backup sub-installer, or enable/disable a backup timer. An update
# leaves any timer an admin already has exactly as it is.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "FAIL: $*"; exit 1; }
bash -n install-ubuntu.sh || fail "install-ubuntu.sh does not parse"
for needle in \
  'SHAM_BACKUP_FILES' 'SHAM_BACKUP_DB' 'backup_choice' \
  'BACKUP_ON' 'DBBACKUP_ON' \
  'install-file-backup.sh' 'install-db-backup.sh'; do
  if grep -q -- "$needle" install-ubuntu.sh; then
    fail "install-ubuntu.sh still carries backup activation/scheduling: $needle"
  fi
done
if grep -E 'systemctl (enable|disable)[^#]*BACKUP' install-ubuntu.sh >/dev/null; then
  fail "install-ubuntu.sh still enables or disables a backup timer"
fi
grep -q 'Settings > Backup' install-ubuntu.sh \
  || fail "install-ubuntu.sh does not point the admin at Settings > Backup"
echo "backup-default: installer carries no backup activation or scheduling"
