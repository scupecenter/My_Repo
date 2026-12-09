-- 4010_ops_limits_view_caps (hardcoded-constants sweep, owner decision 2026-12-04): the list and view caps join the operational limits
-- (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes until a System Admin saves a value
-- (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row ops_limits_update).
-- Mirror: db/sql/4010_ops_limits_view_caps.sql (kept identical to prisma/migrations/4010_ops_limits_view_caps/migration.sql).
--
--   data_hub.max_items   (5, 1..20):        items in one Data hub widget list (data-hub.service.ts wrote 5).
--   logs.filter_window   (20000, 1000..100000): newest rows the log + Filter tree reads (logs.service.ts wrote 20000).
--   filters.catalog_cap  (500, 50..5000):   values one filter field offers (filter-catalog.service.ts wrote 500).
--   relations.max_rows   (200, 50..2000):   rows of one related-entities list (entity-related.service.ts wrote 200).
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
  IF position('data_hub.max_items' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''data_hub.max_items'', ''group'', ''rows'', ''unit'', ''entries'', ''default'', 5, ''min'', 1, ''max'', 20),'
    || E'\n    jsonb_build_object(''key'', ''logs.filter_window'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 20000, ''min'', 1000, ''max'', 100000),'
    || E'\n    jsonb_build_object(''key'', ''filters.catalog_cap'', ''group'', ''rows'', ''unit'', ''entries'', ''default'', 500, ''min'', 50, ''max'', 5000),'
    || E'\n    jsonb_build_object(''key'', ''relations.max_rows'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 200, ''min'', 50, ''max'', 2000),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_view_caps_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('data_hub.max_items', 'logs.filter_window', 'filters.catalog_cap', 'relations.max_rows'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the list and view caps join Settings > Security > Limits (migration 4010).');
