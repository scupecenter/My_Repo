-- SET-PROP-1 follow-up (door rule): job_hours_json() was a SECURITY DEFINER reader granted to pmis_app with no
-- actor or job check. Its callers are the schedules screen (a signed-in admin), admin_save_job_hours (gated) and
-- the scheduler refresh() (a signed boot_config job since 4873). This adds the house door rule: a signed-in
-- person or a signed job. 2772 is applied on main and stays untouched; this replaces the body.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'job_hours_json' AND p.pronargs = 0
  ) THEN
    RAISE EXCEPTION 'anchor: job_hours_json() from 2772 not found';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION job_hours_json() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  row jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  SELECT jsonb_build_object(
    'hours', COALESCE((SELECT j.hours FROM public.settings_job_hours j ORDER BY j.id DESC LIMIT 1), public.job_hours_defaults()),
    'version', COALESCE((SELECT floor(extract(epoch from j.updated_at))::bigint FROM public.settings_job_hours j ORDER BY j.id DESC LIMIT 1), 0),
    'updated_at', (SELECT j.updated_at FROM public.settings_job_hours j ORDER BY j.id DESC LIMIT 1),
    'updated_by', (SELECT j.updated_by FROM public.settings_job_hours j ORDER BY j.id DESC LIMIT 1)
  ) INTO row;
  RETURN row;
END;
$$;

ALTER FUNCTION public.job_hours_json() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.job_hours_json() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.job_hours_json() TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.job_hours_json() TO pmis_app;
  END IF;
END $$;
