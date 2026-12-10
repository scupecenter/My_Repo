-- 4016_ops_limits_list_caps (hardcoded-constants sweep, Ahmed's standing lane 2026-12-04): the remaining list caps join the
-- operational limits (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes
-- until a System Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row
-- ops_limits_update). Mirror: db/sql/4016_ops_limits_list_caps.sql (kept identical to prisma/migrations/4016_ops_limits_list_caps/migration.sql).
--
--   scenario.gate_events_max       (500, 1..2000): gate events of a site (scenario.service.ts wrote 500).
--   logs.sessions_max              (500, 1..2000): sessions of the online-now list (logs.service.ts wrote 500).
--   master_import.staff_rows_max   (2000, 1..10000): staff sheet rows a master import workbook stages (master-import.service.ts wrote 2000).
--   templates.list_values_max      (5000, 1..20000): values of the dropdown list values export (templates.service.ts wrote 5000).
--   import.error_rows_max          (5000, 1..20000): error rows of the import batch error report (import.service.ts wrote 5000).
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
  IF position('scenario.gate_events_max' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''scenario.gate_events_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 500, ''min'', 1, ''max'', 2000),\n    jsonb_build_object(''key'', ''logs.sessions_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 500, ''min'', 1, ''max'', 2000),\n    jsonb_build_object(''key'', ''master_import.staff_rows_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 2000, ''min'', 1, ''max'', 10000),\n    jsonb_build_object(''key'', ''templates.list_values_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 5000, ''min'', 1, ''max'', 20000),\n    jsonb_build_object(''key'', ''import.error_rows_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 5000, ''min'', 1, ''max'', 20000),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_list_caps_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('scenario.gate_events_max', 'logs.sessions_max', 'master_import.staff_rows_max', 'templates.list_values_max', 'import.error_rows_max'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the remaining list caps join Settings > Security > Limits (migration 4016).');
