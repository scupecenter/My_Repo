-- 99963_automation_tower_read_door: the Automation Control Tower read and
-- silent-failure scan of migration 99962 never worked for a real caller.
-- Two missing pieces, nothing else:
--   1. The tower service read job_registry/job_runs directly as the app
--      role; app_grants.sql revokes every right on job_runs from sham_app
--      and pmis_app (0045: job runs are read only through the log doors),
--      so GET /settings/automation-tower answered 403 for every admin,
--      System Admin included. automation_tower_jobs_json() is the definer
--      read door for exactly that per-loop heartbeat/success/outcome
--      summary, gated like automation_silent_alerts_json() of 99962
--      (app_actor_is_admin('settings', 'view')).
--   2. automation_silent_alerts (99962) was granted only to
--      pmis_reset_owner, never to the definer owner of
--      silent_failure_scan() / automation_silent_raise() /
--      automation_silent_alerts_json(), so every scan failed with
--      permission denied (the retry door answered ok=false) and the
--      alerts read always came back empty. The definer gets exactly
--      SELECT, INSERT, UPDATE on that one table; the app roles keep no
--      direct right (app_grants.sql revokes the blanket grant).
-- Numbered 99963 (verified free on this tree and in the reservations
-- registry) so it sorts after 99962, whose table and functions it
-- completes, and before the 9997 policy sweep and the 9998 definer
-- patch, in lexicographic migration order on a fresh database. No new
-- table, permission key, settings key or default change.
-- Mirror: db/sql/99963_automation_tower_read_door.sql (byte-identical).

CREATE OR REPLACE FUNCTION automation_tower_jobs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
             'code', r.code,
             'last_heartbeat', (SELECT max(started_at) FROM public.job_runs x WHERE x.name = r.code),
             'last_success', (SELECT max(finished_at) FROM public.job_runs x WHERE x.name = r.code AND x.outcome = 'ok'),
             'last_outcome', (SELECT outcome FROM public.job_runs x WHERE x.name = r.code ORDER BY started_at DESC LIMIT 1))
           ORDER BY r.code)
         FROM public.job_registry r), '[]'::jsonb);
END $$;

GRANT SELECT ON public.job_registry, public.job_runs TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.automation_silent_alerts TO pmis_definer;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION automation_tower_jobs_json() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION automation_tower_jobs_json() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION automation_tower_jobs_json() TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION automation_tower_jobs_json() TO sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION automation_tower_jobs_json() TO sham_app';
  END IF;
END $$;
