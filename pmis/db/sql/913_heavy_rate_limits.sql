-- 0913_heavy_rate_limits: per-person rate limits for the heavy authenticated routes (S-3 of the security review, 2026-11-29).
-- Mirror: db/sql/913_heavy_rate_limits.sql (kept identical to prisma/migrations/0913_heavy_rate_limits/migration.sql).
-- Depends on 0402_ops_limits (the ops.limits setting and ops_limits_catalogue()) and on 0571 (the catalogue tail it patches).
--
-- Three more limits in the existing Settings > Security > Limits list, not new settings (one place per kind of thing):
-- rate.export_per_minute (default 10), rate.import_per_minute (default 10) and rate.search_per_minute (default 60), each per
-- person per minute, range 0 to the cap, 0 = no limit. They guard the expensive routes (a Master export build, a Master
-- import upload or apply, the global search) so a stolen session or a runaway client cannot hammer them; ordinary reads
-- stay unlimited. The enforcement is in the API (in memory per person, one process, resets on restart: the deployment is
-- one server, so this is documented rather than replaced).
-- ops_limits_catalogue() is an accumulating function, so it is patched in place and never rebuilt from an old copy.
-- Idempotent: a second run finds the rows and changes nothing. No table, no data written, no permission widened.

DO $$
DECLARE
  d text;
  tail text := E'''max'', 6000))';
  n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('rate.export_per_minute' IN d) > 0 THEN RETURN; END IF;
  -- The list ends with the entry of the migration that touched it last (0571 thumbnails: 'max', 6000).
  n := (length(d) - length(replace(d, tail, ''))) / length(tail);
  IF n <> 1 THEN
    RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found';
  END IF;
  d := replace(d, tail, left(tail, length(tail) - 1) || E',\n    jsonb_build_object(''key'', ''rate.export_per_minute'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 10, ''min'', 0, ''max'', 600),\n    jsonb_build_object(''key'', ''rate.import_per_minute'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 10, ''min'', 0, ''max'', 600),\n    jsonb_build_object(''key'', ''rate.search_per_minute'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 60, ''min'', 0, ''max'', 6000))');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('heavy_rate_limits_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('rate.export_per_minute', 'rate.import_per_minute', 'rate.search_per_minute'), 'setting', 'ops.limits'),
        'S-3: per-person rate limits for export, import and search join Settings > Security > Limits (migration 0913).');
