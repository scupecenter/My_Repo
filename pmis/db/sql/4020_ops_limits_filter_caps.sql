-- 4020_ops_limits_filter_caps (hardcoded-constants sweep, Ahmed's standing lane 2026-12-04): the last caps of the sweep join the
-- operational limits (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes
-- until a System Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row
-- ops_limits_update). Mirror: db/sql/4020_ops_limits_filter_caps.sql (kept identical to prisma/migrations/4020_ops_limits_filter_caps/migration.sql).
--
--   views.filter_registers_max   (60, 1..500): registers the filter catalogue offers (filter-catalog.service.ts wrote 60).
--   views.filter_issues_max      (10, 1..100): validation issues a filter check returns (filter-compiler.ts wrote 10).
--   master_import.diff_rows_max  (200000, 1000..1000000): diff rows the master comparison export includes (master-import.service.ts wrote 200000).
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
  IF position('views.filter_registers_max' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''views.filter_registers_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 60, ''min'', 1, ''max'', 500),\n    jsonb_build_object(''key'', ''views.filter_issues_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 10, ''min'', 1, ''max'', 100),\n    jsonb_build_object(''key'', ''master_import.diff_rows_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 200000, ''min'', 1000, ''max'', 1000000),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_filter_caps_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('views.filter_registers_max', 'views.filter_issues_max', 'master_import.diff_rows_max'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the filter catalogue, filter validation and master-comparison caps join Settings > Security > Limits (migration 4020).');
