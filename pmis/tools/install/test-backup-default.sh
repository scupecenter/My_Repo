#!/usr/bin/env bash
# Backup is ON by default and AUTO (update) never turns it off silently
# (architectural audit item 9, 2026-12-21). Extracts the marked decision
# block from install-ubuntu.sh and exercises it: default on, AUTO on,
# explicit off recorded and warned, previous explicit off kept, and an
# explicit choice always wins over an already-configured backup.
set -euo pipefail
cd "$(dirname "$0")"
block=$(sed -n '/# BEGIN backup-default/,/# END backup-default/p' install-ubuntu.sh)
[[ -n $block ]] || { echo "FAIL: backup-default block not found in install-ubuntu.sh"; exit 1; }
warn() { echo "WARN: $*"; }
# run_case name auto env_files env_db conf_backup db_backup expect_files expect_db [seed_env] [expect_env]
run_case() {
  local name=$1 AUTO=$2 SHAM_BACKUP_FILES=$3 SHAM_BACKUP_DB=$4
  local tmp; tmp=$(mktemp -d)
  local CONF_DIR=$tmp SYSTEM_ENV_FILE=$tmp/system.env
  printf '%s' "${9-}" > "$SYSTEM_ENV_FILE"
  [[ $5 == 1 ]] && : > "$CONF_DIR/backup.env"
  local DB_BACKUP_ENV=$tmp/db-backup.env
  [[ $6 == 1 ]] && : > "$DB_BACKUP_ENV"
  local out; out=$(eval "$block"; echo "RESULT $BACKUP_ON $DBBACKUP_ON")
  local got; got=$(sed -n 's/^RESULT //p' <<<"$out")
  [[ $got == "$7 $8" ]] || {
    echo "FAIL $name: BACKUP_ON/DBBACKUP_ON=$got, expected $7/$8"; rm -rf "$tmp"; exit 1; }
  if [[ $7 == 0 || $8 == 0 ]]; then
    grep -q '^WARN:.*OFF' <<<"$out" || {
      echo "FAIL $name: backup off without a warning (silent off)"; rm -rf "$tmp"; exit 1; }
  fi
  if [[ -n ${10-} ]]; then
    grep -qx "${10}" "$SYSTEM_ENV_FILE" || {
      echo "FAIL $name: expected recorded line '${10}' in system env, got:"; cat "$SYSTEM_ENV_FILE"
      rm -rf "$tmp"; exit 1; }
  fi
  echo "ok $name (files=$7 db=$8)"
  rm -rf "$tmp"
}
run_case "interactive default" 0 "" "" 0 0 1 1
run_case "AUTO update default (was silently off)" 1 "" "" 0 0 1 1
run_case "AUTO keeps configured backup" 1 "" "" 1 1 1 1
run_case "explicit off is honoured and recorded" 1 off off 0 0 0 0 "" "BACKUP_FILES=off"
run_case "explicit off beats configured backup" 1 off off 1 1 0 0 "" "BACKUP_DB=off"
run_case "previous explicit off is kept on AUTO" 1 "" "" 0 0 0 0 $'BACKUP_FILES=off\nBACKUP_DB=off\n'
run_case "previous explicit off beats configured backup" 1 "" "" 1 1 0 0 $'BACKUP_FILES=off\nBACKUP_DB=off\n'
run_case "explicit on beats previous off and is recorded" 1 on on 0 0 1 1 $'BACKUP_FILES=off\nBACKUP_DB=off\n' "BACKUP_FILES=on"
run_case "explicit off replaces previous on record" 1 off off 0 0 0 0 $'BACKUP_FILES=on\nBACKUP_DB=on\n' "BACKUP_DB=off"
run_case "explicit on" 1 on on 0 0 1 1
echo "backup-default: all cases pass"
