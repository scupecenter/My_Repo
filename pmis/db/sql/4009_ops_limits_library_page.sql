-- 4009_ops_limits_library_page (hardcoded-constants sweep, owner decision 2026-12-04): the largest page of the document archive list joins the
-- operational limits (Settings > Security > Limits, setting ops.limits). Default is the old number, so nothing changes until a System Admin saves a value
-- (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max, audit row ops_limits_update).
-- Mirror: db/sql/4009_ops_limits_library_page.sql (kept identical to prisma/migrations/4009_ops_limits_library_page/migration.sql).
--
--   library.page_max 200 (50..1000): library.service.ts rows() capped a requested page at 200.
--
-- ops_limits_catalogue() is an accumulating function, so it is patched in place from its live definition; the patch refuses to run if the start of the
-- list is not found exactly once. Idempotent. No table, no permission.

DO $$
DECLARE
  d text;
  p text := 'jsonb_build_array(';
  n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('library.page_max' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''library.page_max'', ''group'', ''rows'', ''unit'', ''rows'', ''default'', 200, ''min'', 50, ''max'', 1000),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_library_page_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('library.page_max'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the largest archive page joins Settings > Security > Limits (migration 4009).');
