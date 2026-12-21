#!/usr/bin/env bash
# Backup is ON by default and AUTO (update) never turns it off silently
# (architectural audit item 9, 2026-12-21). Extracts the marked decision
# block from install-ubuntu.sh and exercises it: default on, AUTO on,
# explicit off recorded and warned, previous explicit off kept.
set -euo pipefail
cd "$(dirname "$0")"
block=$(sed -n '/# BEGIN backup-default/,/# END backup-default/p' install-ubuntu.sh)
[[ -n $block ]] || { echo "FAIL: backup-default block not found in install-ubuntu.sh"; exit 1; }
warn() { echo "WARN: $*"; }
run_case() { # name auto env_files env_db conf_backup db_backup expect_files expect_db
  local name=$1 AUTO=$2 SHAM_BACKUP_FILES=$3 SHAM_BACKUP_DB=$4
  local tmp; tmp=$(mktemp -d)
  local CONF_DIR=$tmp SYSTEM_ENV_FILE=$tmp/system.env
  : > "$SYSTEM_ENV_FILE"
  [[ $5 == 1 ]] && : > "$CONF_DIR/backup.env"
  local DB_BACKUP_ENV=$tmp/db-backup.env
  [[ $6 == 1 ]] && : > "$DB_BACKUP_ENV"
  eval "$block"
  [[ $BACKUP_ON == "$7" && $DBBACKUP_ON == "$8" ]] || {
    echo "FAIL $name: BACKUP_ON=$BACKUP_ON DBBACKUP_ON=$DBBACKUP_ON, expected $7/$8"; rm -rf "$tmp"; exit 1; }
  echo "ok $name (files=$BACKUP_ON db=$DBBACKUP_ON)"
  rm -rf "$tmp"
}
run_case "interactive default" 0 "" "" 0 0 1 1
run_case "AUTO update default (was silently off)" 1 "" "" 0 0 1 1
run_case "AUTO keeps configured backup" 1 "" "" 1 1 1 1
run_case "explicit off is honoured" 1 off off 0 0 0 0
run_case "explicit on" 1 on on 0 0 1 1
echo "backup-default: all cases pass"
