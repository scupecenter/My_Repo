-- 1250_loop_periods: the background loop periods join the operational limits, and the TV refresh joins ui.features (Settings deep review item 4).
-- Mirror: apps/api/prisma/migrations/1250_loop_periods/migration.sql (kept byte-identical).
--
-- WHY. The periods of the background workers were numbers in the code (document text indexing 5 minutes, scheduled exports and the notification policy
-- hourly, outbound webhooks and web push 30 seconds, alerts 5 minutes, job history purge daily, the backup check 6 hours, the mail queue one minute,
-- import resume 2 minutes), and the dashboard TV wall refreshed every 60 seconds in the web code. A System Admin could not see or change them. The
-- server periods now live in the guarded setting ops.limits (Settings > Security > Limits, 0402); the TV refresh joins the polling section of
-- ui.features (Settings > Screens > Interface, 0849). Every default is the number the code used before, so nothing changes until an admin changes one.
--
-- WHAT THIS ADDS.
--   1. Ten keys in ops_limits_catalogue() (group system, unit seconds), patched in place, anchored on the first key of its list, idempotent (the
--      pattern of 0563, 0571 and 0531). The API loops read their period at every arm through the 30-second ops-limits cache, so a change applies on
--      the next tick.
--   2. tv_seconds (60) in the seed of ui_features_seed() and in the known keys of ui_features_validate(jsonb), patched in place, idempotent.
-- NOT HERE, on purpose: the 30-second refresh of the ops-limits cache itself (reading its own period from the cache it refreshes is circular, and a
-- long value would stall every other limit) and the 1-second re-read of the maintenance flag during a data reset (a request-path freshness budget,
-- not a background loop). Both stay in the code; the reasons are recorded in the spec.

-- the tables below have forced row-level security; this runs as the migration role, which sees every region
SELECT set_config('app.region_ids', '*', true);

-- 1. The ten loop periods
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''jobs.text_index_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 300, ''min'', 60, ''max'', 3600),\n    jsonb_build_object(''key'', ''jobs.export_schedules_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 3600, ''min'', 300, ''max'', 86400),\n    jsonb_build_object(''key'', ''jobs.outbound_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 30, ''min'', 10, ''max'', 600),\n    jsonb_build_object(''key'', ''jobs.notify_policy_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 3600, ''min'', 300, ''max'', 86400),\n    jsonb_build_object(''key'', ''jobs.alerts_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 300, ''min'', 60, ''max'', 3600),\n    jsonb_build_object(''key'', ''jobs.purge_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 86400, ''min'', 3600, ''max'', 604800),\n    jsonb_build_object(''key'', ''jobs.backup_check_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 21600, ''min'', 3600, ''max'', 172800),\n    jsonb_build_object(''key'', ''jobs.mail_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 60, ''min'', 15, ''max'', 600),\n    jsonb_build_object(''key'', ''jobs.push_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 30, ''min'', 10, ''max'', 600),\n    jsonb_build_object(''key'', ''jobs.import_resume_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 120, ''min'', 30, ''max'', 3600),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('jobs.text_index_seconds' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

-- 2. The TV refresh in ui.features (seed + known keys), patched in place
DO $$
DECLARE
  d text;
  seed_old text := '"data_hub_seconds": 60}';
  seed_new text := '"data_hub_seconds": 60, "tv_seconds": 60}';
  keys_old text := '(''menu_seconds'', ''presence_seconds'', ''data_hub_seconds'')';
  keys_new text := '(''menu_seconds'', ''presence_seconds'', ''data_hub_seconds'', ''tv_seconds'')';
BEGIN
  d := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('tv_seconds' IN d) = 0 THEN
    IF position(seed_old IN d) = 0 THEN RAISE EXCEPTION 'ui_features_seed(): the polling seed was not found'; END IF;
    EXECUTE replace(d, seed_old, seed_new);
  END IF;
  d := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('tv_seconds' IN d) = 0 THEN
    IF position(keys_old IN d) = 0 THEN RAISE EXCEPTION 'ui_features_validate(jsonb): the polling keys were not found'; END IF;
    EXECUTE replace(d, keys_old, keys_new);
  END IF;
END $$;
