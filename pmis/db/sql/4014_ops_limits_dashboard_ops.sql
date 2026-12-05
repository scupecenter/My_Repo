-- 4014_ops_limits_dashboard_ops (hardcoded-constants sweep, Ahmed's standing lane 2026-12-04): the ops dashboard materials
-- top-10 sizes join the operational limits (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes
-- until a System Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row
-- ops_limits_update). Mirror: db/sql/4014_ops_limits_dashboard_ops.sql (kept identical to prisma/migrations/4014_ops_limits_dashboard_ops/migration.sql).
--
--   dashboard.top_shortages_max   (10, 1..50): rows of the top_shortages list of the materials section (dashboard-ops.service.ts wrote 10).
--   dashboard.by_contractor_max   (10, 1..50): rows of the by_contractor summary of the materials section (dashboard-ops.service.ts wrote 10).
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
  IF position('dashboard.top_shortages_max' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''dashboard.top_shortages_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 10, ''min'', 1, ''max'', 50),'
    || E'\n    jsonb_build_object(''key'', ''dashboard.by_contractor_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 10, ''min'', 1, ''max'', 50),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_dashboard_ops_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('dashboard.top_shortages_max', 'dashboard.by_contractor_max'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the ops dashboard materials top-10 sizes join Settings > Security > Limits (migration 4014).');
