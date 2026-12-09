-- 1845: file export from the audit archive (the read on top of the 1844 archive). The exact-count door of the export cap check,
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

-- The archive has a decision in the data reset plan: KEEP (action 'log'), like audit_log itself. The reset refuses a
-- table without a decision ("tables without a decision"), and the archive is audit evidence: a reset leaves its rows
-- untouched, so it needs no exemption in the rows check (0371 pattern, patched in place and idempotent).
DO $$
DECLARE def text; n text := '''data_reset_requests'', ''data_reset_request_files'', ''data_reset_archives''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''audit_log_archive''' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log-list anchor was not found'; END IF;
    EXECUTE replace(def, n, n || ', ''audit_log_archive''');
  END IF;
END $$;

-- The rights of the reset role for the classified table (0146: "classify it, then grant"): the plan guard requires
-- SELECT on every plan table and UPDATE on the keep/log ones (LOCK TABLE ... IN SHARE MODE needs it). The archive is
-- append-only and written by the purge as definer; the reset role reads and locks it but never writes it.
GRANT SELECT, UPDATE ON public.audit_log_archive TO pmis_reset_owner;
