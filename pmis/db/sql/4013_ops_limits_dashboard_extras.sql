-- 4013_ops_limits_dashboard_extras (hardcoded-constants sweep, Ahmed's standing lane 2026-12-04): the dashboard risk top-10
-- sizes join the operational limits (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes
-- until a System Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row
-- ops_limits_update). Mirror: db/sql/4013_ops_limits_dashboard_extras.sql (kept identical to prisma/migrations/4013_ops_limits_dashboard_extras/migration.sql).
--
--   dashboard.decisions_max   (10, 1..50): decision cards of the risk matrix answer (dashboard-extras.service.ts wrote 10).
--   dashboard.open_risks_max  (10, 1..50): rows of the top_open_risks list (dashboard-extras.service.ts wrote 10).
--
-- The caps are enforced by the API (the numbers were never in SQL). ops_limits_catalogue() is an accumulating function, so it is patched in
-- place from its live definition; the patch refuses to run if the start of the list is not found exactly once. Idempotent. No table, no permission.

DO $$
DECLARE
  d text;
  p text := 'jsonb_build_array(';
  n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('dashboard.decisions_max' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''dashboard.decisions_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 10, ''min'', 1, ''max'', 50),'
    || E'\n    jsonb_build_object(''key'', ''dashboard.open_risks_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 10, ''min'', 1, ''max'', 50),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_dashboard_extras_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('dashboard.decisions_max', 'dashboard.open_risks_max'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the dashboard risk top-10 sizes join Settings > Security > Limits (migration 4013).');
