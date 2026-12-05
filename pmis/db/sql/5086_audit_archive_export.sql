-- 5086: file export from the audit archive (the read on top of the 5085 archive). The exact-count door of the export cap check,
-- mirroring log_audit_count; the rows themselves stream through audit_archive_read, and the job, file and download ride the
-- existing export engine (document_export_jobs + object storage) with the kind audit_archive_export. System Admin only, as for
-- every archive read; no new permission key.

CREATE OR REPLACE FUNCTION public.audit_archive_count(p jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n bigint;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'audit archive: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT count(*) INTO n FROM public.audit_log_archive a
  WHERE (p ->> 'from' IS NULL OR a."at" >= (p ->> 'from')::timestamptz)
    AND (p ->> 'to' IS NULL OR a."at" < (p ->> 'to')::timestamptz)
    AND (p ->> 'action' IS NULL OR a.action = p ->> 'action')
    AND (p ->> 'q' IS NULL OR a.entity_id = p ->> 'q' OR a.request_id = p ->> 'q' OR a.module_key = p ->> 'q');
  RETURN n;
END $$;

-- Owner and grants, as in 5085.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.audit_archive_count(jsonb) OWNER TO pmis_definer;
    REVOKE ALL ON FUNCTION public.audit_archive_count(jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.audit_archive_count(jsonb) TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.audit_archive_count(jsonb) TO pmis_app;
  END IF;
END $$;
