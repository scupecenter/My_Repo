-- 4006_ops_limits_site_lists (hardcoded-constants sweep, owner decision 2026-12-04): the Site ID list caps join the operational limits
-- (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes until a System Admin saves a value
-- (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row ops_limits_update).
-- Mirror: db/sql/4006_ops_limits_site_lists.sql (kept identical to prisma/migrations/4006_ops_limits_site_lists/migration.sql).
--
--   search.max_site_ids (1000, 100..10000): Site IDs in one pasted search (common/site-search.ts wrote 1000).
--   lists.max_site_ids  (500, 50..5000):    Site IDs in one list filter: documents grid, site lists, template site lists (each wrote 500).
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
  IF position('search.max_site_ids' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''search.max_site_ids'', ''group'', ''rows'', ''unit'', ''sites'', ''default'', 1000, ''min'', 100, ''max'', 10000),'
    || E'\n    jsonb_build_object(''key'', ''lists.max_site_ids'', ''group'', ''rows'', ''unit'', ''sites'', ''default'', 500, ''min'', 50, ''max'', 5000),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_site_lists_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('search.max_site_ids', 'lists.max_site_ids'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the Site ID list caps join Settings > Security > Limits (migration 4006).');
