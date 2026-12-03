-- 4015_ops_limits_dashboard_filters (hardcoded-constants sweep, Ahmed's standing lane 2026-12-04): the dashboard filter and
-- picker option caps join the operational limits (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes
-- until a System Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row
-- ops_limits_update). Mirror: db/sql/4015_ops_limits_dashboard_filters.sql (kept identical to prisma/migrations/4015_ops_limits_dashboard_filters/migration.sql).
--
--   dashboard.phase_sets_max       (100, 1..1000): distinct phases of the phase site sets (dashboard.service.ts wrote 100).
--   dashboard.filter_phases_max    (200, 1..1000): phase values the dashboard filter bar offers (dashboard.service.ts wrote 200).
--   dashboard.filter_clusters_max  (500, 1..2000): cluster codes the dashboard filter bar offers (dashboard.service.ts wrote 500).
--   dashboard.delay_parties_max    (500, 1..2000): external parties the delay periods answer offers for the party picker (delay-periods.service.ts wrote 500).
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
  IF position('dashboard.phase_sets_max' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''dashboard.phase_sets_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 100, ''min'', 1, ''max'', 1000),\n    jsonb_build_object(''key'', ''dashboard.filter_phases_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 200, ''min'', 1, ''max'', 1000),\n    jsonb_build_object(''key'', ''dashboard.filter_clusters_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 500, ''min'', 1, ''max'', 2000),\n    jsonb_build_object(''key'', ''dashboard.delay_parties_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 500, ''min'', 1, ''max'', 2000),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_dashboard_filters_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('dashboard.phase_sets_max', 'dashboard.filter_phases_max', 'dashboard.filter_clusters_max', 'dashboard.delay_parties_max'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the dashboard filter and picker option caps join Settings > Security > Limits (migration 4015).');
