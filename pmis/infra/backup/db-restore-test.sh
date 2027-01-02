#!/usr/bin/env bash
# PMO/PMIS: periodic restore test of the nightly pg_dump copy. Takes the newest snapshot of the dump repository (DB_DUMP_RESTIC_REPOSITORY,
# written by db-dump.sh), restores it into a scratch database (name starts with drill_), checks that it is a real PMO/PMIS database
# (migrations recorded, the core tables present, the same newest migration as the live database or older), and drops the scratch database.
# Run by the in-system weekly restore test (Settings > Backup activation), as postgres. No systemd timer. Writes one job_runs row (name db_restore_test). A failure is written to
# the System Log (source backup, level error) and raises the security alert backup_late; a pass writes an info row.
# It never touches the live database. Exit status: 0 pass, 1 the restore test failed, 2 it could not run.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=db-common.sh
. "$HERE/db-common.sh"

: "${DB_DUMP_RESTIC_REPOSITORY:?db-restore-test: set DB_DUMP_RESTIC_REPOSITORY in $DB_BACKUP_ENV}"
: "${DB_DUMP_RESTIC_PASSWORD_FILE:?db-restore-test: set DB_DUMP_RESTIC_PASSWORD_FILE in $DB_BACKUP_ENV}"
[[ -r $DB_DUMP_RESTIC_PASSWORD_FILE ]] || { echo "db-restore-test: cannot read $DB_DUMP_RESTIC_PASSWORD_FILE" >&2; exit 2; }
for c in restic pg_restore createdb dropdb psql flock; do command -v "$c" >/dev/null || { echo "db-restore-test: $c is not installed" >&2; exit 2; }; done
export RESTIC_REPOSITORY=$DB_DUMP_RESTIC_REPOSITORY
export RESTIC_PASSWORD_FILE=$DB_DUMP_RESTIC_PASSWORD_FILE

# Point 28 (restore-test half): one run at a time. A timer firing beside a
# manual run must not create a second scratch database or double-report.
# Append, never truncate: a pre-planted symlink at the lock path cannot be
# used to truncate another file, and the lock itself is the open description.
exec 9>>"${DB_RESTORE_TEST_LOCK:-/var/tmp/db-restore-test.lock}"
if ! flock -n 9; then echo "db-restore-test: another run is already in progress" >&2; exit 2; fi
SCRATCH="drill_$(date +%Y%m%d%H%M%S)"
[[ $SCRATCH == drill_* ]] || exit 2
WORK=$(mktemp -d /tmp/db-restore-test.XXXXXX)
RUN_ID=$(db_job_start db_restore_test)
cleanup() { dropdb -p "$PMIS_DB_PORT" --if-exists "$SCRATCH" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

log_row() { db_psql -v lvl="$1" -v msg="$2" >/dev/null 2>&1 <<'SQL' || true
SELECT log_system_write(:'lvl'::text, 'backup', :'msg'::text, '{"script":"db-restore-test"}'::jsonb, NULL, NULL);
SQL
}
# One outbox only: emit onto automation_event_outbox when the automation bus
# exists (guarded; dedupe per run + outcome). No parallel queue: job_runs and
# the System Log remain the delivery/dead-letter record.
outbox_emit() { db_psql -v outcome="$1" -v detail="$2" >/dev/null 2>&1 <<'SQL' || true
SELECT set_config('backup.outcome', :'outcome', false);
SELECT set_config('backup.detail', :'detail', false);
DO $$
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name = 'automation_event_outbox'
                   AND column_name = 'subject_key') THEN
    INSERT INTO public.automation_event_outbox
      (source, event, subject, subject_key, dedupe_key, status, attempts, available_at)
    VALUES ('backup', 'backup.restore_test.' || current_setting('backup.outcome'),
      jsonb_build_object('script', 'db-restore-test', 'detail', current_setting('backup.detail')),
      'backup:db-restore-test',
      'backup:db-restore-test:' || current_setting('backup.outcome') || ':'
        || extract(epoch FROM now())::bigint::text,
      'pending', 0, now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
END $$;
SQL
}
# Retry with backoff for the repository read: 3 attempts, 5s/15s. A final
# failure is the dead letter (job_runs failed + alert below), never silent.
retry() {
  local attempt=1 delay=5
  until "$@"; do
    (( attempt >= 3 )) && return 1
    sleep "$delay"; delay=$((delay * 3)); attempt=$((attempt + 1))
  done
}
fail() {
  echo "db-restore-test: $*" >&2
  log_row error "Restore test of the nightly database copy failed: $*"
  db_psql -v msg="Restore test of the nightly database copy failed: $*" >/dev/null 2>&1 <<'SQL' || true
SELECT backup_late_alert(:'msg'::text);
SQL
  outbox_emit failed "$*"
  db_job_finish "$RUN_ID" failed "" "$*" ""
  exit 1
}

retry restic restore latest --tag db-dump --target "$WORK" >/dev/null 2>&1 || fail "no snapshot could be restored from the dump repository"
DUMP=$(find "$WORK" -type f -name '*.dump' | sort | tail -1)
[[ -n $DUMP && -s $DUMP ]] || fail "the snapshot holds no dump file"
AGE_H=$(( ( $(date +%s) - $(stat -c %Y "$DUMP") ) / 3600 ))
# the file time is the restore time on some restic versions: the name carries the dump time (db-YYYYMMDD-HHMM.dump)
STAMP=$(basename "$DUMP" | sed -n 's/.*-\([0-9]\{8\}\)-\([0-9]\{4\}\)\.dump$/\1 \2/p')
if [[ -n $STAMP ]]; then
  read -r D T <<<"$STAMP"
  AGE_H=$(( ( $(date +%s) - $(date -d "${D:0:4}-${D:4:2}-${D:6:2} ${T:0:2}:${T:2:2}" +%s) ) / 3600 ))
fi
(( AGE_H <= ${BACKUP_LATE_HOURS:-26} )) || fail "the newest dump is ${AGE_H} hours old (limit ${BACKUP_LATE_HOURS:-26})"

createdb -p "$PMIS_DB_PORT" "$SCRATCH" || fail "cannot create the scratch database"
# Seal the scratch database before any restored data lands in it: no other
# role may connect to the restored copy while the test reads it.
psql -X -q -v ON_ERROR_STOP=1 -p "$PMIS_DB_PORT" -d postgres -c "REVOKE ALL ON DATABASE \"$SCRATCH\" FROM PUBLIC" >/dev/null \
  || fail "cannot seal the scratch database"
# roles that do not exist here only matter for GRANT lines (the dump keeps no owners or privileges); anything else is a failure
pg_restore -p "$PMIS_DB_PORT" -d "$SCRATCH" --no-owner --no-privileges --exit-on-error "$DUMP" 2>"$WORK/restore.err" \
  || fail "pg_restore failed: $(head -c 300 "$WORK/restore.err" | tr '\n' ' ')"

sq() { psql -X -q -At -v ON_ERROR_STOP=1 -p "$PMIS_DB_PORT" -d "$1" -c "$2"; }
TRACK=$(sq "$SCRATCH" "SELECT CASE WHEN to_regclass('sham_admin.migrations') IS NOT NULL THEN 'sham_admin' ELSE 'pmis_admin' END") || fail "the restored database has no migration record"
MIG=$(sq "$SCRATCH" "SELECT count(*) FROM $TRACK.migrations") || fail "the restored database has no migration record"
(( MIG > 0 )) || fail "the restored database has no recorded migrations"
for t in users groups audit_log; do
  [[ $(sq "$SCRATCH" "SELECT to_regclass('public.$t') IS NOT NULL") == t ]] || fail "the restored database has no table $t"
done
LIVE_MIG=$(sq "$PMIS_DB_NAME" "SELECT count(*) FROM $TRACK.migrations" 2>/dev/null || echo "")
if [[ -n $LIVE_MIG ]] && (( MIG > LIVE_MIG )); then fail "the restored copy has more migrations ($MIG) than the live database ($LIVE_MIG)"; fi
TABLES=$(sq "$SCRATCH" "SELECT count(*) FROM pg_stat_user_tables")

echo "db-restore-test: pass ($(basename "$DUMP"), ${AGE_H} h old, $TABLES tables, $MIG migrations recorded)"
log_row info "Restore test of the nightly database copy passed ($(basename "$DUMP"), ${AGE_H} h old, $TABLES tables)."
outbox_emit ok "$(basename "$DUMP")"
db_job_finish "$RUN_ID" ok "$TABLES" "" "{\"dump\":\"$(basename "$DUMP")\",\"age_hours\":$AGE_H,\"migrations\":$MIG}"
