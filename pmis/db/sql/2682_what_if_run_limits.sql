-- 2682_what_if_run_limits (REP1-P-M5, OWASP review, medium): the what-if run is capped per person and per statement, and both numbers are Settings.
-- Mirror: apps/api/prisma/migrations/2682_what_if_run_limits/migration.sql (kept identical to db/sql/2682_what_if_run_limits.sql).
-- Depends on 0402_ops_limits (the ops.limits setting and ops_limits_catalogue()) and on 2681 (the what-if functions).
--
-- Report 1 finding P-M5: "region-null leak + run endpoint no rate-limit / timeout".
--   Region-null leak: closed in 2681 already (a scenario or a baseline row with no region is read only by the caller whose regions are every region; a caller limited to some
--   regions gets none of them, and cannot hide or overwrite one). A test now pins that.
--   Run endpoint: 10 runs a minute per person was fixed in the code, and nothing bounded the time of one run. Two more limits join the existing list
--   Settings > Security > Limits (one place per kind of thing, no new setting, no new function, no grant):
--     rate.what_if_run_per_minute  default 10, range 0 to 600, 0 = no limit (the former fixed number, so nothing changes until an admin saves a value)
--     what_if.run_timeout_seconds  default 30, range 1 to 300: the longest one run or save may take; PostgreSQL cancels it (statement_timeout, transaction-local) and the
--                                  answer is 422 with a message to narrow the run to one region or site.
-- ops_limits_catalogue() is an accumulating function, so it is patched in place (anchored on its first key) and never rebuilt from an old copy.
-- Idempotent: a second run finds the rows and changes nothing. No table, no data written, no permission widened.

DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''rate.what_if_run_per_minute'', ''group'', ''exports'', ''unit'', ''per_minute'', ''default'', 10, ''min'', 0, ''max'', 600),\n    jsonb_build_object(''key'', ''what_if.run_timeout_seconds'', ''group'', ''exports'', ''unit'', ''seconds'', ''default'', 30, ''min'', 1, ''max'', 300),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('rate.what_if_run_per_minute' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('what_if_run_limits_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('rate.what_if_run_per_minute', 'what_if.run_timeout_seconds'), 'setting', 'ops.limits'),
        'REP1-P-M5: the what-if run gets a per-person rate limit and a time limit, both in Settings > Security > Limits (migration 2682).');
