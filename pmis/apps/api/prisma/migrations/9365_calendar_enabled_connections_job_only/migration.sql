-- 9365_calendar_enabled_connections_job_only: calendar_enabled_connections() (4252) lists every enabled connection and its owner for the hourly sync worker.
-- Mirror: db/sql/9365_calendar_enabled_connections_job_only.sql (kept identical).
-- It only refused a signed-in actor, so any user-less session of the application role could call it. It now needs the signed job context of the sync worker
-- (app_ctx_get('job_name') = 'calendar_sync', set by app_begin; never a plain setting, which pmis_app can change). Body otherwise as in 4252.
-- No table and no permission key. EXECUTE stays with pmis_app; the owner is unchanged.

CREATE OR REPLACE FUNCTION calendar_enabled_connections() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id) ORDER BY c.created_at)
                   FROM public.calendar_connections c WHERE c.enabled), '[]'::jsonb);
END $$;

DO $$
BEGIN
  ALTER FUNCTION calendar_enabled_connections() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION calendar_enabled_connections() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION calendar_enabled_connections() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_enabled_connections() TO pmis_app;
  END IF;
END $$;
