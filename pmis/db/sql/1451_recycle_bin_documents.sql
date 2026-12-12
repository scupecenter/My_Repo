-- 1451_recycle_bin_documents (contract 0.15.1451, ENG-2 step 1): the withdrawn document files in the recycle bin, read only.
-- Mirror: db/sql/1451_recycle_bin_documents.sql (kept identical).
--
-- A withdrawn file is never deleted (document_files keeps the row with withdrawn_at and withdrawn_by). This migration adds only the reader recycle_bin_documents_json(): System Admin only, the
-- files withdrawn inside the retention window of the existing setting recycle_bin.settings (30 to 730 days, default 90), newest first, at most 500. It changes no table, no role, no profile,
-- no grant on data and no row level security policy. The restore door for a file (admin_restore_document_file) is a separate step that needs the owner's explicit yes.

CREATE OR REPLACE FUNCTION recycle_bin_documents_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer; items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'recycle bin: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  days := coalesce((SELECT (value ->> 'retention_days')::integer FROM public.settings WHERE key = 'recycle_bin.settings'), 90);
  SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'withdrawn_at' DESC), '[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object('id', f.id, 'slot_id', f.slot_id, 'original_name', f.original_name, 'version', f.version, 'size_bytes', f.size_bytes,
      'site_id', sl.site_id, 'site_code', s.site_code, 'doc_type_code', dt.code, 'doc_type_name_en', dt.name_en, 'doc_type_name_ar', dt.name_ar,
      'withdrawn_at', f.withdrawn_at, 'withdrawn_by', f.withdrawn_by, 'withdrawn_by_name', u.display_name,
      'restorable_until', f.withdrawn_at + make_interval(days => days)) AS x
    FROM public.document_files f
    JOIN public.document_slots sl ON sl.id = f.slot_id
    JOIN public.document_types dt ON dt.id = sl.doc_type_id
    LEFT JOIN public.sites s ON s.id = sl.site_id
    LEFT JOIN public.users u ON u.id = f.withdrawn_by
    WHERE f.withdrawn_at IS NOT NULL AND f.withdrawn_at >= now() - make_interval(days => days)
    ORDER BY f.withdrawn_at DESC LIMIT 500) q;
  RETURN jsonb_build_object('retention_days', days, 'items', items);
END $$;

DO $$
BEGIN
  ALTER FUNCTION recycle_bin_documents_json() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION recycle_bin_documents_json() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION recycle_bin_documents_json() TO pmis_app;
  END IF;
END $$;
