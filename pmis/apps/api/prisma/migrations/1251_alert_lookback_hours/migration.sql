-- 1251_alert_lookback_hours: the failed-jobs lookback joins the operational limits, and the Online-now sessions listing reads the session idle setting (Settings deep review item 12A remainder).
-- Mirror: apps/api/prisma/migrations/1251_alert_lookback_hours/migration.sql (kept byte-identical).
--
-- WHY. Two numbers of the same family sat in the code where a System Admin could not see or change them. The admin alerts strip looked back a hardcoded 24 hours for failed
-- job runs; that becomes the limit jobs.alert_lookback_hours in the guarded setting ops.limits, edited in Settings > Security > Limits like every operational limit (0402),
-- with the number the code used before as its default. And the Online-now sessions listing filtered on a hardcoded 8 hours, the same concept and the same number as the
-- session idle setting that session.service already reads through ops_limit('session.idle_hours'); the listing now reads that setting too, so one value governs the one
-- concept (decRC-1: one source for one meaning).
--
-- WHAT THIS ADDS. One key, jobs.alert_lookback_hours (group system, unit hours, default 24, min 1, max 168), patched into ops_limits_catalogue() in place, anchored on the
-- first key of the list, idempotent (the pattern of 0563, 0571 and 0531). session.idle_hours already exists in the catalogue (0402); only the code alignment changes, in
-- logs.service.ts. Both services read the values through the 30-second ops-limits cache, so a change applies within 30 seconds.

-- the tables below have forced row-level security; this runs as the migration role, which sees every region
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''jobs.alert_lookback_hours'', ''group'', ''system'', ''unit'', ''hours'', ''default'', 24, ''min'', 1, ''max'', 168),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('jobs.alert_lookback_hours' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;
