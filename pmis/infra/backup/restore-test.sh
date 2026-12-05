#!/usr/bin/env bash
# GSDN Workspace: monthly automated restore test. Restores the latest pgBackRest backup into a scratch cluster with
# db-restore.sh, then verifies on the scratch database: the row count of every user table, and the audit and security
# hash chains (log_chain_verify_slice, the same checks as log_verify_chain). Prints a block for infra/restore-drill.md.
# Never touches the live cluster: db-restore.sh refuses the live data directory and the live ports.
#
# Settings (in db-backup.env, written by install-db-backup.sh):
#   RESTORE_TEST_PGDATA   scratch data directory; must be empty or new, outside the live data directory
#   RESTORE_TEST_PORT     scratch port; neither 5432 nor the live PMIS port
# The test is skipped (exit 0 with a note) when either is empty.
#
# Run by the gsdn-pmis-db-restore-test.timer (monthly) or by hand:
#   sudo -u postgres RESTORE_TEST_PGDATA=/var/restore/pmis-test RESTORE_TEST_PORT=55433 /usr/local/lib/gsdn-pmis/restore-test.sh
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

if [[ -z ${RESTORE_TEST_PGDATA:-} || -z ${RESTORE_TEST_PORT:-} ]]; then
  echo "restore-test: RESTORE_TEST_PGDATA/RESTORE_TEST_PORT not set; skipping (set them in db-backup.env to enable)."
  exit 0
fi

VSQL=$(mktemp /tmp/restore-test-verify-XXXXXX.sql)
trap 'rm -f "$VSQL"' EXIT
cat >"$VSQL" <<'SQL'
\set ON_ERROR_STOP on
-- Exact row count of every user table, then the audit and security hash chains verified with the internal slice
-- verifier (the same checks as log_verify_chain; the public function needs an app System Admin context, which a
-- scratch psql session does not have). Any break or an empty database raises and fails the run.
DO $$
DECLARE h record; v record; t text; c bigint; n_tables int := 0;
BEGIN
  FOR t IN SELECT format('%I.%I', schemaname, relname) FROM pg_stat_user_tables ORDER BY 1 LOOP
    EXECUTE 'SELECT count(*) FROM ' || t INTO c;
    n_tables := n_tables + 1;
    RAISE NOTICE 'count % = %', t, c;
  END LOOP;
  IF n_tables = 0 THEN RAISE EXCEPTION 'restore-test: no user tables in the restored database'; END IF;
  RAISE NOTICE 'counted % user tables', n_tables;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'log_chain_verify_slice') THEN
    RAISE NOTICE 'restore-test: log_chain_verify_slice not present (schema before 054); chain check skipped';
    RETURN;
  END IF;
  FOR h IN SELECT log, seq FROM public.log_chain_heads LOOP
    SELECT * INTO v FROM public.log_chain_verify_slice(h.log, 0, h.seq, repeat('0', 64));
    RAISE NOTICE 'chain %: % row(s) checked, % break(s)', h.log, v.checked, jsonb_array_length(v.breaks);
    IF jsonb_array_length(v.breaks) > 0 THEN
      RAISE EXCEPTION 'restore-test: % chain broken: %', h.log, v.breaks;
    END IF;
  END LOOP;
END $$;
SQL

echo "== restore-test: restoring the latest backup into $RESTORE_TEST_PGDATA (port $RESTORE_TEST_PORT)"
t0=$(date +%s)
"$HERE/db-restore.sh" --pgdata "$RESTORE_TEST_PGDATA" --port "$RESTORE_TEST_PORT" --verify-sql "$VSQL"
t1=$(date +%s)

cat <<EOF

- Automated restore test $(date -I) (gsdn-pmis-db-restore-test)
- Restore: $((t1 - t0)) s into $RESTORE_TEST_PGDATA (port $RESTORE_TEST_PORT)
- Row counts and chain verification: see the output above (any break or a count of 0 tables fails the run)
- Result: pass
EOF
