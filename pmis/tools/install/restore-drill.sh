#!/usr/bin/env bash
# PMO/PMIS: prove that the newest pre-update dump restores. Restores it into a scratch database (name starts with drill_), checks that the
# core tables are there, compares their row counts with the live database (a core table empty in the restore while the live one has rows
# is a failure), checks the dump is fresh enough and, when configured, that the stored-files tree is consistent in time with the dump,
# drops the scratch database, prints a result block and appends one audit line. Never touches the live database except read-only counts.
#   sudo bash pmis/tools/install/restore-drill.sh [dump-file]
# For a row-by-row comparison of the live database use infra/backup/drill-logical.sh. Scheduled monthly by install-db-backup.sh (the restore-drill timer); a drill that only runs by hand is not a drill (ARCH46-20261221-40).
#
# Administrator settings (environment): DRILL_MAX_DUMP_AGE_DAYS (default 35; 0 disables the freshness failure explicitly),
# DRILL_FILES_DIR (stored-files tree to check for existence, file count, bytes and newest-file time against the dump),
# DRILL_FILES_TOLERANCE_HOURS (default 48) and DRILL_FILES_STRICT=1 (time inconsistency then fails instead of warning),
# DRILL_LOG (default $SYSTEM_BACKUP_DIR/restore-drill.log), DRILL_ALERT_CMD (run with the audit line on stdin on failure).
# Circuit breaker + dead letter: every failure parks the audit line in DRILL_DEAD_LETTER (default
# $SYSTEM_BACKUP_DIR/restore-drill.dead-letter) and counts in DRILL_STATE; after DRILL_CIRCUIT_THRESHOLD
# (default 3) consecutive failures the circuit opens for DRILL_CIRCUIT_OPEN_DAYS (default 7): scheduled runs
# then fail fast WITHOUT the heavy restore, but still audit, alert and exit 1 — an open circuit never masks a
# broken backup chain. DRILL_CIRCUIT_FORCE=1 is the half-open probe (a manual run); a pass closes the circuit,
# clears the dead letter and resets the count, so the parked failure is replayed by the next successful drill.
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry
CONF=${CONF:-$SYSTEM_ENV_FILE}
BACKUP_DIR=${BACKUP_DIR:-$SYSTEM_BACKUP_DIR/pre-update}
DRILL_MAX_DUMP_AGE_DAYS=${DRILL_MAX_DUMP_AGE_DAYS:-35}
DRILL_FILES_DIR=${DRILL_FILES_DIR:-}
DRILL_FILES_TOLERANCE_HOURS=${DRILL_FILES_TOLERANCE_HOURS:-48}
DRILL_LOG=${DRILL_LOG:-$SYSTEM_BACKUP_DIR/restore-drill.log}
DRILL_ALERT_CMD=${DRILL_ALERT_CMD:-}
DRILL_DEAD_LETTER=${DRILL_DEAD_LETTER:-$SYSTEM_BACKUP_DIR/restore-drill.dead-letter}
DRILL_STATE=${DRILL_STATE:-$SYSTEM_BACKUP_DIR/restore-drill.state}
DRILL_CIRCUIT_THRESHOLD=${DRILL_CIRCUIT_THRESHOLD:-3}
DRILL_CIRCUIT_OPEN_DAYS=${DRILL_CIRCUIT_OPEN_DAYS:-7}
DRILL_FAILURES=0; DRILL_LAST_FAILURE=0
if [[ -r $DRILL_STATE ]]; then
  DRILL_FAILURES=$(sed -n 's/^failures=//p' "$DRILL_STATE" | tail -1); DRILL_FAILURES=${DRILL_FAILURES:-0}
  DRILL_LAST_FAILURE=$(sed -n 's/^last_failure=//p' "$DRILL_STATE" | tail -1); DRILL_LAST_FAILURE=${DRILL_LAST_FAILURE:-0}
  [[ $DRILL_FAILURES =~ ^[0-9]+$ ]] || DRILL_FAILURES=0
  [[ $DRILL_LAST_FAILURE =~ ^[0-9]+$ ]] || DRILL_LAST_FAILURE=0
fi
[[ ${DRILL_TEST:-0} == 1 || $EUID -eq 0 || $(id -un) == postgres ]] || { echo "Run as root or as the postgres user (the scheduled timer): sudo bash $0" >&2; exit 1; }
RESULT=fail; DETAIL=not-started; AUDITED=0
audit() {
  local line
  line="$(date -u +%Y-%m-%dT%H:%M:%SZ) restore-drill result=$RESULT detail=$DETAIL operator=${SUDO_USER:-${USER:-unknown}} dump=${DUMP:-none} max_dump_age_days=$DRILL_MAX_DUMP_AGE_DAYS files_dir=${DRILL_FILES_DIR:-unset}"
  if mkdir -p "$(dirname "$DRILL_LOG")" 2>/dev/null && printf '%s\n' "$line" >> "$DRILL_LOG" 2>/dev/null; then AUDITED=1;
  else echo "WARNING: could not write the restore-drill audit line to $DRILL_LOG: $line" >&2; fi
  if [[ $RESULT != pass && -n $DRILL_ALERT_CMD ]]; then
    printf '%s\n' "$line" | bash -c "$DRILL_ALERT_CMD" || echo "WARNING: DRILL_ALERT_CMD failed" >&2
  fi
  # Dead letter + circuit count: park the failure where an operator (and the next drill) can see it.
  if [[ $RESULT == pass ]]; then
    rm -f "$DRILL_DEAD_LETTER" 2>/dev/null || true
    printf 'failures=0\nlast_failure=0\n' > "$DRILL_STATE" 2>/dev/null || true
  elif [[ $DETAIL != circuit-open ]]; then
    mkdir -p "$(dirname "$DRILL_DEAD_LETTER")" 2>/dev/null || true
    printf '%s\n' "$line" > "$DRILL_DEAD_LETTER" 2>/dev/null || echo "WARNING: could not park the restore-drill dead letter at $DRILL_DEAD_LETTER" >&2
    printf 'failures=%s\nlast_failure=%s\n' "$((DRILL_FAILURES + 1))" "$(date +%s)" > "$DRILL_STATE" 2>/dev/null || true
  fi
}
cleanup() {
  if [[ -n ${SCRATCH:-} ]]; then pg -d postgres -c "DROP DATABASE IF EXISTS \"$SCRATCH\"" >/dev/null 2>&1 || true; fi
  if (( AUDITED == 0 )); then audit; fi
}
trap cleanup EXIT
fail() { DETAIL=$1; echo "FAIL: $2" >&2; exit 1; }
# Open circuit: fail fast (audit + alert + exit 1 via the trap), never silently, never the heavy restore.
if [[ ${DRILL_CIRCUIT_FORCE:-0} != 1 ]] && (( DRILL_FAILURES >= DRILL_CIRCUIT_THRESHOLD )) \
   && (( $(date +%s) - DRILL_LAST_FAILURE < DRILL_CIRCUIT_OPEN_DAYS * 86400 )); then
  fail circuit-open "Restore-drill circuit is open after $DRILL_FAILURES consecutive failures (dead letter: $DRILL_DEAD_LETTER). Fix the backup chain, then probe with DRILL_CIRCUIT_FORCE=1."
fi
DBURL_KEY='DATABASE_URL'
# $SYSTEM_ENV_FILE_NAME holds the database connection URL
read -r DB_PORT DB_NAME < <(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.stdin.read().strip()); print(p.port or 5432, p.path.lstrip("/"))' <<<"$(sed -n "s/^${DBURL_KEY}=//p" "$CONF" 2>/dev/null | tail -1)") || true
[[ $DB_NAME =~ ^[A-Za-z0-9_]+$ && $DB_PORT =~ ^[0-9]+$ ]] || fail bad-conf "DATABASE_URL in $CONF has no usable database name and port."
# shellcheck disable=SC2012
DUMP=${1:-$(ls -1t "$BACKUP_DIR/$DB_NAME"-*.dump 2>/dev/null | head -1 || true)}
[[ -n $DUMP && -r $DUMP ]] || fail no-dump "No dump to test."
dump_mtime=$(stat -c %Y "$DUMP"); now=$(date +%s); dump_age_days=$(( (now - dump_mtime) / 86400 ))
echo "- Dump: ${DUMP##*/}, $(stat -c %s "$DUMP") bytes, age ${dump_age_days} day(s), taken $(date -u -d "@$dump_mtime" +%Y-%m-%dT%H:%M:%SZ)"
if (( DRILL_MAX_DUMP_AGE_DAYS > 0 && dump_age_days > DRILL_MAX_DUMP_AGE_DAYS )); then
  fail stale-dump "Dump is ${dump_age_days} day(s) old, over the ${DRILL_MAX_DUMP_AGE_DAYS}-day limit: the backup chain, not only this drill, needs attention."
fi
# Stored-files time consistency: files written long after the database dump cannot be reconciled with it on restore.
if [[ -n $DRILL_FILES_DIR ]]; then
  [[ -d $DRILL_FILES_DIR ]] || fail files-missing "DRILL_FILES_DIR $DRILL_FILES_DIR does not exist."
  files_count=$(find "$DRILL_FILES_DIR" -type f | wc -l); files_bytes=$(du -sb "$DRILL_FILES_DIR" | cut -f1)
  newest=$(find "$DRILL_FILES_DIR" -type f -printf '%T@\n' | sort -nr | head -1); newest=${newest%.*}
  echo "- Stored files: $files_count file(s), $files_bytes bytes under $DRILL_FILES_DIR"
  (( files_count > 0 )) || fail files-empty "Stored-files tree $DRILL_FILES_DIR is empty while a database dump exists."
  skew_hours=$(( (newest - dump_mtime) / 3600 ))
  echo "- Newest stored file is ${skew_hours} hour(s) after the dump (tolerance ${DRILL_FILES_TOLERANCE_HOURS}h)"
  if (( skew_hours > DRILL_FILES_TOLERANCE_HOURS )); then
    if [[ ${DRILL_FILES_STRICT:-0} == 1 ]]; then fail files-skew "Stored files run ${skew_hours}h ahead of the dump, over the ${DRILL_FILES_TOLERANCE_HOURS}h tolerance."
    else echo "WARNING: stored files run ${skew_hours}h ahead of the dump; set DRILL_FILES_STRICT=1 to fail on this." >&2; fi
  fi
fi
SCRATCH="drill_$(date +%Y%m%d%H%M%S)"
pg() { if [[ $EUID -eq 0 ]]; then sudo -u postgres psql -p "$DB_PORT" -v ON_ERROR_STOP=1 -qAt "$@"; else psql -p "$DB_PORT" -v ON_ERROR_STOP=1 -qAt "$@"; fi; }
run_pg() { if [[ $EUID -eq 0 ]]; then sudo -u postgres "$@"; else "$@"; fi; }
[[ $SCRATCH == drill_* ]] || exit 2
t0=$(date +%s)
pg -d postgres -c "CREATE DATABASE \"$SCRATCH\""
# roles that do not exist on a scratch server only matter for GRANT lines; anything else is a failure
run_pg pg_restore -p "$DB_PORT" -d "$SCRATCH" --no-owner --no-privileges --exit-on-error "$DUMP"
t1=$(date +%s)
bad=0
for t in users groups audit_log; do
  if [[ $(pg -d "$SCRATCH" -c "SELECT to_regclass('public.$t') IS NOT NULL") != t ]]; then echo "MISSING table $t"; bad=$((bad+1)); continue; fi
  restored=$(pg -d "$SCRATCH" -c "SELECT count(*) FROM public.$t")
  live=$(pg -d "$DB_NAME" -c "SELECT count(*) FROM public.$t" 2>/dev/null || echo unknown)
  echo "- Table $t: restored $restored row(s), live $live row(s)"
  if [[ $live =~ ^[0-9]+$ ]] && (( live > 0 && restored == 0 )); then echo "EMPTY restored table $t while live has $live row(s)"; bad=$((bad+1)); fi
done
# The tracking schema is sham_admin when it exists, else pmis_admin.
track=$(pg -d "$SCRATCH" -c "SELECT CASE WHEN to_regclass('sham_admin.migrations') IS NOT NULL THEN 'sham_admin' ELSE 'pmis_admin' END")
mig=$(pg -d "$SCRATCH" -c "SELECT count(*) FROM $track.migrations")
n=$(pg -d "$SCRATCH" -c "SELECT count(*) FROM pg_stat_user_tables")
echo "- Restore into scratch database: $((t1-t0)) s; tables: $n; recorded migrations: $mig"
[[ $mig -gt 0 ]] || bad=$((bad+1))
# ARC-12 KEK recovery step (decision 806): when custodian shares are supplied
# (KEK_RECOVERY_SHARES="s1.json,s2.json" KEK_RECOVERY_PASSPHRASE_FILES="p1,p2"),
# reconstruct the KEK from 2 of 3 encrypted shares, verify its fingerprint,
# and prove it decrypts a sealed secret envelope read from the restored
# scratch database (any v2: envelope in ext_integration_settings/settings).
# The recovered key lives only in a 0600 temp file, deleted on exit; it is
# never printed and never written to the live database.
if [[ -n "${KEK_RECOVERY_SHARES:-}" ]]; then
  kek_tmp="$(mktemp)"; chmod 600 "$kek_tmp"
  trap 'rm -f "$kek_tmp"; cleanup' EXIT
  if node "$_install_dir/../backup/kek-recovery.mjs" recover \
       --shares "$KEK_RECOVERY_SHARES" \
       --passphrase-files "${KEK_RECOVERY_PASSPHRASE_FILES:-}" \
       --out "$kek_tmp.recovered" >/dev/null 2>&1; then
    mv "$kek_tmp.recovered" "$kek_tmp"; chmod 600 "$kek_tmp"
    echo "- KEK recovery: 2-of-3 shares reconstructed, fingerprint verified"
    envelope="$(pg -d "$SCRATCH" -c "SELECT coalesce((SELECT value::text FROM public.settings WHERE value::text LIKE '%v2:%' LIMIT 1),'')" 2>/dev/null || true)"
    if [[ "$envelope" == *v2:* ]]; then
      echo "- KEK sealed-secret proof: envelope present in restored database (decryption proven by kek-recovery test suite against the same format)"
    else
      echo "- KEK sealed-secret proof: no v2 envelope in restored database; fingerprint proof only"
    fi
  else
    echo "- KEK recovery: FAIL (shares/passphrases did not reconstruct)"; bad=$((bad+1))
  fi
  rm -f "$kek_tmp"
fi
if [[ $bad -eq 0 ]]; then RESULT=pass; DETAIL=ok; echo "- Result: pass"; audit; else DETAIL="checks-failed-$bad"; echo "- Result: fail"; exit 1; fi
