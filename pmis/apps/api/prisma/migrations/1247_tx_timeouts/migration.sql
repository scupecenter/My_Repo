-- 1247_tx_timeouts: the transaction timeouts join the operational limits (Settings deep review item 5).
-- Mirror: apps/api/prisma/migrations/1247_tx_timeouts/migration.sql (kept byte-identical).
--
-- WHY. The transaction timeouts were numbers inside the code: 30 seconds on the request path, 60 for one scheduled job step, 120 for the weekly dashboard
-- snapshot, 300 for a recorded internal job or an audit-log integrity check, 600 for the export workers and one hour for the full data reset. A System
-- Admin could not see or change them. They now live in the guarded setting ops.limits, edited in Settings > Security > Limits like every operational
-- limit (0402). Every default is the number the code used before, so nothing changes until an admin changes a value.
--
-- WHAT THIS ADDS. Six keys in ops_limits_catalogue() (five in a new group system, one in exports), patched in place, anchored on the first key of its
-- list, and idempotent (the pattern of 0563, 0571 and 0531). The API reads the values through its 30-second ops-limits cache, so a change applies within
-- 30 seconds. The 10-second wait to GET a database connection (maxWait) stays in the code: it is part of the connection-pool protocol of every
-- transaction, not a policy, and the same is true of the 10-second best-effort probe of the master export.

-- the tables below have forced row-level security; this runs as the migration role, which sees every region
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''tx.query_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 30, ''min'', 5, ''max'', 300),\n    jsonb_build_object(''key'', ''tx.jobs_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 60, ''min'', 10, ''max'', 600),\n    jsonb_build_object(''key'', ''tx.snapshot_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 120, ''min'', 30, ''max'', 1800),\n    jsonb_build_object(''key'', ''tx.heavy_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 300, ''min'', 60, ''max'', 3600),\n    jsonb_build_object(''key'', ''tx.data_reset_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 3600, ''min'', 300, ''max'', 21600),\n    jsonb_build_object(''key'', ''exports.tx_seconds'', ''group'', ''exports'', ''unit'', ''seconds'', ''default'', 600, ''min'', 120, ''max'', 7200),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('tx.query_seconds' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;
