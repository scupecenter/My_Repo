#!/usr/bin/env bash
# PMO/PMIS: go back to the previous release after an update (code only, or code and database).
#   sudo bash pmis/tools/install/rollback.sh              swap the API and the web app back to the previous release
#   sudo bash pmis/tools/install/rollback.sh --with-db    also restore the database from the newest pre-update dump
# The installer keeps the previous API in <API_ROOT>.old and the previous web app in <WEB_ROOT>.old, and takes a database dump before it changes
# anything (pre-update-backup.sh). Without --with-db the database keeps the migrations the update applied; only use that when the previous release
# still runs on them. With --with-db everything entered after the dump is lost: the current database is renamed, not dropped, so it can be put back.
# Rolling back twice returns to the newer release. Settings ($SYSTEM_ENV_FILE_NAME, certificates, document store) are not touched.
#
# Failure is explicit, never a success exit (ARCH46-20261221-41): a missing previous web release, a missing or failing
# post-rollback health gate, a failed service start, or a failed swap all exit non-zero. Every run appends one audit
# line to $ROLLBACK_LOG (default: $SYSTEM_BACKUP_DIR/rollback.log) with the time, operator, mode, the release versions
# before/after where readable, and the result; on failure $ROLLBACK_ALERT_CMD, when the administrator configured one,
# is run with the result line on stdin so the failure reaches a human instead of only a terminal.
# Administrator settings (environment): HEALTH_GATE=<path|none> (default: health-gate.sh beside this script; "none"
# is the explicit, audited opt-out), ROLLBACK_LOG=<path>, ROLLBACK_ALERT_CMD=<command>,
# ROLLBACK_ALLOW_NO_WEB=1 (API-only install with no previous web release), NGINX_REQUIRED=1 (a failed nginx reload
# then fails the rollback instead of warning).
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry
API_ROOT=${API_ROOT:-$SYSTEM_OPT_DIR/api}
WEB_ROOT=${WEB_ROOT:-$SYSTEM_WEB_DIR}
CONF=${CONF:-$SYSTEM_ENV_FILE}
BACKUP_DIR=${BACKUP_DIR:-$SYSTEM_BACKUP_DIR/pre-update}
SYSTEMCTL=${SYSTEMCTL:-systemctl}
HEALTH_GATE=${HEALTH_GATE:-$_install_dir/health-gate.sh}
ROLLBACK_LOG=${ROLLBACK_LOG:-$SYSTEM_BACKUP_DIR/rollback.log}
ROLLBACK_ALERT_CMD=${ROLLBACK_ALERT_CMD:-}
WITH_DB=0; [[ ${1-} == --with-db ]] && WITH_DB=1
if [[ -n ${1-} && $WITH_DB -eq 0 ]]; then echo "usage: rollback.sh [--with-db]" >&2; exit 2; fi
[[ ${ROLLBACK_TEST:-0} == 1 || $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }

version_of() { # readable release version of a tree, or "unknown"; never fails the rollback by itself
  local d=$1 v=''
  if [[ -r $d/VERSION ]]; then v=$(head -1 "$d/VERSION" 2>/dev/null || true);
  elif [[ -r $d/package.json ]]; then v=$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$d/package.json" | head -1 || true); fi
  printf '%s' "${v:-unknown}"
}
API_BEFORE=$(version_of "$API_ROOT"); API_TARGET=$(version_of "$API_ROOT.old")
WEB_BEFORE=$(version_of "$WEB_ROOT"); WEB_TARGET=$(version_of "$WEB_ROOT.old")
AUDITED=0
audit() { # $1 = result word; one append-only line per run, failure to audit is reported, not hidden
  local line
  line="$(date -u +%Y-%m-%dT%H:%M:%SZ) rollback result=$1 with_db=$WITH_DB operator=${SUDO_USER:-${USER:-unknown}} api=$API_BEFORE->$API_TARGET web=$WEB_BEFORE->$WEB_TARGET health_gate=$HEALTH_GATE"
  if mkdir -p "$(dirname "$ROLLBACK_LOG")" 2>/dev/null && printf '%s\n' "$line" >> "$ROLLBACK_LOG" 2>/dev/null; then
    AUDITED=1
  else
    echo "WARNING: could not write the rollback audit line to $ROLLBACK_LOG: $line" >&2
  fi
  if [[ $1 != ok && -n $ROLLBACK_ALERT_CMD ]]; then
    printf '%s\n' "$line" | bash -c "$ROLLBACK_ALERT_CMD" || echo "WARNING: ROLLBACK_ALERT_CMD failed" >&2
  fi
}
on_exit() { local rc=$?; if (( rc != 0 && AUDITED == 0 )); then audit "failed-exit-$rc"; fi; }
trap on_exit EXIT

[[ -d $API_ROOT.old ]] || { echo "There is no previous API release ($API_ROOT.old). Nothing to roll back to." >&2; exit 1; }
if [[ -d $WEB_ROOT && ! -d $WEB_ROOT.old && ${ROLLBACK_ALLOW_NO_WEB:-0} != 1 ]]; then
  echo "There is no previous web release ($WEB_ROOT.old). Refusing a half rollback; set ROLLBACK_ALLOW_NO_WEB=1 for an API-only install." >&2; exit 1
fi
if [[ $HEALTH_GATE != none && ! -f $HEALTH_GATE ]]; then
  echo "Health gate $HEALTH_GATE is missing. Refusing to roll back without a post-rollback health check; set HEALTH_GATE=none to opt out explicitly." >&2; exit 1
fi
swap() { local d=$1; [[ -d $d.old ]] || { echo "Missing previous release: $d.old" >&2; return 1; }; mv "$d" "$d.swap" && mv "$d.old" "$d" && mv "$d.swap" "$d.old"; }

DB_NAME=''; DB_PORT=''; DUMP=''
if (( WITH_DB )); then
  [[ -r $CONF ]] || { echo "No $CONF: cannot tell which database to restore." >&2; exit 1; }
# $SYSTEM_ENV_FILE_NAME holds the database connection URL
  read -r DB_PORT DB_NAME < <(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.stdin.read().strip()); print(p.port or 5432, p.path.lstrip("/"))' <<<"$(sed -n 's/^DATABASE_URL=//p' "$CONF" | tail -1)") || true
  [[ $DB_NAME =~ ^[A-Za-z0-9_]+$ && $DB_PORT =~ ^[0-9]+$ ]] || { echo "DATABASE_URL in $CONF has no usable database name and port." >&2; exit 1; }
  # shellcheck disable=SC2012
  DUMP=$(ls -1t "$BACKUP_DIR/$DB_NAME"-*.dump 2>/dev/null | head -1 || true)
  [[ -n $DUMP ]] || { echo "No pre-update dump for $DB_NAME in $BACKUP_DIR." >&2; exit 1; }
  sudo -u postgres pg_restore -l "$DUMP" >/dev/null || { echo "The dump $DUMP cannot be read." >&2; exit 1; }
fi

echo "==> Stopping the API"
$SYSTEMCTL stop $SYSTEM_API_UNIT ${SYSTEM_WORKER_UNIT:-${SYSTEM_API_UNIT%-api}-worker} || $SYSTEMCTL stop $SYSTEM_API_UNIT
if (( WITH_DB )); then
  KEEP_NAME="${DB_NAME}_before_rollback_$(date -u +%Y%m%d%H%M%S)"
  echo "==> Restoring $DB_NAME from $DUMP (the current database is kept as $KEEP_NAME)"
  psql_pg() { sudo -u postgres psql -p "$DB_PORT" -v ON_ERROR_STOP=1 -qAt -d postgres "$@"; }
  psql_pg -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$DB_NAME' AND pid <> pg_backend_pid()" >/dev/null
  psql_pg -c "ALTER DATABASE \"$DB_NAME\" RENAME TO \"$KEEP_NAME\""
  if ! { sudo -u postgres createdb -p "$DB_PORT" "$DB_NAME" && sudo -u postgres pg_restore -p "$DB_PORT" -d "$DB_NAME" --exit-on-error "$DUMP"; }; then
    echo "The restore failed. Putting the current database back." >&2
    psql_pg -c "DROP DATABASE IF EXISTS \"$DB_NAME\"" || true
    psql_pg -c "ALTER DATABASE \"$KEEP_NAME\" RENAME TO \"$DB_NAME\""
    $SYSTEMCTL start $SYSTEM_API_UNIT ${SYSTEM_WORKER_UNIT:-${SYSTEM_API_UNIT%-api}-worker} || true
    exit 1
  fi
fi
echo "==> Swapping back to the previous release"
swap "$API_ROOT"
if [[ -d $WEB_ROOT.old ]]; then swap "$WEB_ROOT"; fi
echo "==> Starting the API and worker"
$SYSTEMCTL start $SYSTEM_API_UNIT ${SYSTEM_WORKER_UNIT:-${SYSTEM_API_UNIT%-api}-worker}
if ! $SYSTEMCTL reload nginx 2>/dev/null; then
  if [[ ${NGINX_REQUIRED:-0} == 1 ]]; then echo "ERROR: nginx reload failed after the rollback." >&2; exit 1; fi
  echo "WARNING: nginx reload failed after the rollback (NGINX_REQUIRED=1 makes this a failure)." >&2
fi
if [[ $HEALTH_GATE == none ]]; then
  echo "WARNING: post-rollback health gate explicitly disabled (HEALTH_GATE=none)." >&2
elif ! bash "$HEALTH_GATE"; then
  echo "ERROR: the health check failed after the rollback. The previous release is in place but NOT proven healthy; this rollback is a failure." >&2
  exit 1
fi
audit ok
echo "Rolled back. Run rollback.sh again to return to the newer release."
(( WITH_DB )) && echo "The database from before the rollback is kept as $KEEP_NAME; drop it when it is no longer needed."
exit 0
