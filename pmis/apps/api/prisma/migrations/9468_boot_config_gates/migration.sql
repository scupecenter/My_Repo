-- 9468_boot_config_gates: file_limits_json() (2771) and job_hours_json() (2772) prove their caller in the database.
-- Mirror: db/sql/9468_boot_config_gates.sql (kept byte-identical to prisma/migrations/9468_boot_config_gates/migration.sql).
-- Both are readers granted to pmis_app and answered any session. They now need a signed-in actor, or the API boot read: the signed job context
-- (via = job, job_name = boot_config) that loads the limits before any session exists. Tighten-only: same bodies otherwise; owner and grants stay as 2771 / 2772 set them.
-- The applied migrations 2771 and 2772 are not edited.
CREATE OR REPLACE FUNCTION file_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"company_file_max_mb": 25, "media_export_max_items": 1000, "presence_minutes": 5, "finance_scan_max_rows": 200}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'boot_config') THEN
    RAISE EXCEPTION 'file_limits_json: sign in or boot context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'files.limits';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION job_hours_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"daily": 2, "storage_purge": 3, "malware_rescan": 4, "integrity": 3}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'boot_config') THEN
    RAISE EXCEPTION 'job_hours_json: sign in or boot context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'jobs.hours';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;
