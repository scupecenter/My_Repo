-- 202701021308_report_delivery_purge_job_only: report_delivery_purge() (8633, granted to sham_app by 9340 so the daily purge job can call it) deletes report deliveries
-- and is SECURITY DEFINER. Any signed-in caller of sham_app could run it. It now runs from the job context only: the HMAC-signed session context must say
-- via = 'job' and carry a job name. A plain app.via setting is not used, because sham_app can set it itself; app_ctx_via() and app_ctx_get() read the signed context.
-- Behaviour of the purge itself is unchanged. No table, grant or permission change.
-- Mirror: db/sql/202701021308_report_delivery_purge_job_only.sql (kept identical to prisma/migrations/202701021308_report_delivery_purge_job_only/migration.sql).

SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '9373: run as the migration role (member of pmis_migrator)';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_delivery_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days int; n bigint;
BEGIN
  IF public.app_ctx_via() IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'report deliveries: the purge runs from the job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT CASE WHEN jsonb_typeof(value -> 'retention_days') = 'number' AND (value ->> 'retention_days') ~ '^[0-9]{1,4}$' THEN (value ->> 'retention_days')::int END INTO days
  FROM public.settings WHERE key = 'reports.config';
  days := least(greatest(coalesce(days, 365), 30), 3650);
  DELETE FROM public.report_deliveries WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

ALTER FUNCTION report_delivery_purge() OWNER TO sham_definer;
REVOKE ALL ON FUNCTION report_delivery_purge() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_delivery_purge() TO sham_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION report_delivery_purge() TO sham_app;
  END IF;
END $$;

DO $$
BEGIN
  IF position('the purge runs from the job only' in pg_get_functiondef('public.report_delivery_purge()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '9373: report_delivery_purge does not carry the job gate';
  END IF;
END $$;
