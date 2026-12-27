#!/usr/bin/env bash
# PMO/PMIS: weekly restore test of the stored-files backup (restic). Proves that the newest snapshot is recent, that the repository is
# readable (restic check with a 5% sample of the data), and that real files restore with the size the snapshot lists: up to 20 files, spread
# over the snapshot, are restored into a scratch folder and compared, and the folder is removed. Nothing is written to the live store.
# Run weekly by the in-system scheduler (Settings > Backup) through the files restore-test service,
# as the service user (same environment as files-backup.sh); no installer timer schedules it.
# Each run writes a job_runs row (name files_restore_test); a failed run raises the failed-job alert like any other job.
# Exit status: 0 pass, 1 the restore test failed.
set -euo pipefail

: "${RESTIC_REPOSITORY:?RESTIC_REPOSITORY is not set}"
: "${RESTIC_PASSWORD_FILE:?RESTIC_PASSWORD_FILE is not set}"
[[ -r $RESTIC_PASSWORD_FILE ]] || { echo "files-restore-test: cannot read $RESTIC_PASSWORD_FILE" >&2; exit 1; }
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE
LATE_HOURS=${FILES_BACKUP_LATE_HOURS:-30}
SAMPLE=${FILES_RESTORE_TEST_SAMPLE:-20}

# Point 28 (restore-test half): one run at a time, like db-restore-test.sh.
# Append, never truncate, so a pre-planted symlink cannot truncate a file.
command -v flock >/dev/null || { echo "files-restore-test: flock is not installed" >&2; exit 1; }
exec 9>>"${FILES_RESTORE_TEST_LOCK:-${FILES_RESTORE_TEST_TMP:-/var/tmp}/files-restore-test.lock}"
if ! flock -n 9; then echo "files-restore-test: another run is already in progress" >&2; exit 1; fi
WORK=$(mktemp -d "${FILES_RESTORE_TEST_TMP:-/var/tmp}/files-restore-test.XXXXXX")
RUN_ID=''
trap 'rm -rf "$WORK"' EXIT

record() {
  [[ -n $RUN_ID && -n ${DATABASE_URL:-} ]] || return 0
  psql "$DATABASE_URL" -qAt -v ON_ERROR_STOP=1 -v id="$RUN_ID" -v outcome="$1" -v rows="${2:-}" -v err="${3:-}" -v detail="${4:-}" >/dev/null 2>&1 <<'SQL' || true
SELECT job_run_finish(:'id'::uuid, :'outcome'::text, nullif(:'rows', '')::bigint, nullif(:'err', ''), nullif(:'detail', '')::jsonb);
SQL
}
# One outbox only: emit onto automation_event_outbox when the automation bus
# exists (guarded; dedupe per outcome + time). job_runs stays the
# delivery/dead-letter record; no parallel queue.
outbox_emit() {
  [[ -n ${DATABASE_URL:-} ]] || return 0
  psql "$DATABASE_URL" -qAt -v ON_ERROR_STOP=1 -v outcome="$1" -v detail="$2" >/dev/null 2>&1 <<'SQL' || true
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
      jsonb_build_object('script', 'files-restore-test', 'detail', current_setting('backup.detail')),
      'backup:files-restore-test',
      'backup:files-restore-test:' || current_setting('backup.outcome') || ':'
        || extract(epoch FROM now())::bigint::text,
      'pending', 0, now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
END $$;
SQL
}
# Retry with backoff for repository reads: 3 attempts, 5s/15s.
retry() {
  local attempt=1 delay=5
  until "$@"; do
    (( attempt >= 3 )) && return 1
    sleep "$delay"; delay=$((delay * 3)); attempt=$((attempt + 1))
  done
}
fail() { echo "files-restore-test: $*" >&2; outbox_emit failed "$*"; record failed "" "$*" ""; exit 1; }

if [[ -n ${DATABASE_URL:-} ]] && command -v psql >/dev/null; then
  RUN_ID=$(psql "$DATABASE_URL" -qAt -v ON_ERROR_STOP=1 -v name=files_restore_test -v host="$(hostname)" 2>/dev/null <<'SQL' || true
SELECT job_run_start(:'name'::text, :'host'::text);
SQL
)
fi
command -v restic >/dev/null || fail "restic is not installed"
command -v python3 >/dev/null || fail "python3 is required"

# 1. the newest snapshot is recent
retry restic snapshots latest --json >"$WORK/snap.json" 2>"$WORK/err" || fail "cannot list snapshots: $(head -c 200 "$WORK/err" | tr '\n' ' ')"
AGE_H=$(python3 - "$WORK/snap.json" <<'PY' || true
import json, sys, datetime
s = json.load(open(sys.argv[1]))
if not s: sys.exit(1)
t = max(x["time"] for x in s)
d = datetime.datetime.fromisoformat(t[:19]).replace(tzinfo=datetime.timezone.utc)
print(int((datetime.datetime.now(datetime.timezone.utc) - d).total_seconds() // 3600))
PY
)
[[ -n $AGE_H ]] || fail "the repository has no snapshot"
(( AGE_H <= LATE_HOURS )) || fail "the newest snapshot is ${AGE_H} hours old (limit ${LATE_HOURS})"

# 2. the repository is readable (structure and a sample of the data)
retry restic check --read-data-subset=5% >"$WORK/check.out" 2>&1 || fail "restic check failed: $(tail -c 300 "$WORK/check.out" | tr '\n' ' ')"

# 3. a sample of real files restores with the listed size
retry restic ls latest --json >"$WORK/ls.json" 2>"$WORK/err" || fail "cannot list the snapshot: $(head -c 200 "$WORK/err" | tr '\n' ' ')"
python3 - "$WORK/ls.json" "$SAMPLE" "$WORK/sample.tsv" <<'PY' || fail "the snapshot lists no files"
import json, sys
files = []
for line in open(sys.argv[1]):
    try: o = json.loads(line)
    except ValueError: continue
    if o.get("type") == "file" and o.get("size", 0) > 0: files.append((o["path"], o["size"]))
n = int(sys.argv[2])
if not files: sys.exit(1)
step = max(1, len(files) // n)
pick = files[::step][:n]
open(sys.argv[3], "w").write("".join("%s\t%d\n" % p for p in pick))
PY
N=$(wc -l <"$WORK/sample.tsv")
args=()
while IFS=$'\t' read -r path _; do args+=(--include "$path"); done <"$WORK/sample.tsv"
retry restic restore latest --target "$WORK/out" "${args[@]}" >"$WORK/restore.out" 2>&1 || fail "restore of the sample failed: $(tail -c 300 "$WORK/restore.out" | tr '\n' ' ')"
bad=0
while IFS=$'\t' read -r path size; do
  got=$(stat -c %s "$WORK/out$path" 2>/dev/null || echo -1)
  [[ $got == "$size" ]] || { echo "files-restore-test: $path restored with size $got, listed $size" >&2; bad=$((bad+1)); }
done <"$WORK/sample.tsv"
(( bad == 0 )) || fail "$bad of $N sample files did not restore with the listed size"

echo "files-restore-test: pass (newest snapshot ${AGE_H} h old, repository check ok, $N files restored and compared)"
outbox_emit ok "$N files restored"
record ok "$N" "" "{\"snapshot_age_hours\":$AGE_H,\"files_restored\":$N}"
