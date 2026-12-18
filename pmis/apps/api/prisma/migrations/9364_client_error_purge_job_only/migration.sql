-- 9364_client_error_purge_job_only (follow-up of #3422, 9337): client_error_purge() runs only inside a background job.
-- It is SECURITY DEFINER and pmis_app may execute it (the retention job runs as the app role), so any signed-in session could call it and delete
-- client error reports and alerts older than the retention. The door now refuses a caller whose signed context (app_ctx()) does not say via = 'job' and job_name = 'client_error_purge'
-- (the context JobRunsService.run sets for its own recorded job named client_error_purge). The signed context is read, not app_ctx_via(), which falls back to a client-settable hint.
-- Same signature, owner and grants (re-asserted); the body is otherwise the one of 9337. No table, key or permission change. 9337 is not edited.
-- Mirror: db/sql/9364_client_error_purge_job_only.sql (identical).

CREATE OR REPLACE FUNCTION client_error_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days int := greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'system_log_days')::int, 365), 90); n bigint; m bigint;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'client_error_purge' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501', DETAIL = 'The client error purge runs only as its own background job.';
  END IF;
  DELETE FROM public.client_error_reports WHERE at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.client_error_alerts WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $$;

DO $$
BEGIN
  ALTER FUNCTION client_error_purge() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION client_error_purge() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION client_error_purge() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION client_error_purge() TO pmis_app;
  END IF;
END $$;
