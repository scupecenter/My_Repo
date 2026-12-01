-- 1454_recycle_bin_restore (contract 0.15.1454, ENG-2 step 2): restore a withdrawn document file, and the merged-away sites in the bin (read only).
-- Mirror: db/sql/1454_recycle_bin_restore.sql (kept identical).
--
-- Owner decisions 2026-12-01 17:15 (relayed by Main): the restore door for files, and question A = option 2 (list the merged-away sites read only, with a link to the kept site, no restore).
-- No table, role, profile or row level security policy changes. The only SQL grants are EXECUTE on the two new functions for the app role.
--   1. admin_restore_document_file(file, reason): System Admin only, a reason, the file must be withdrawn inside the retention window of the existing setting recycle_bin.settings. The file
--      returns as the current version (is_current = true, withdrawn_at and withdrawn_by cleared). Refused with 409 `invalid_transition` while the slot is under review or approved, while
--      another version of the same file is current, or when the slot already holds its maximum number of files. The slot status is recomputed like a withdraw does. One audit row
--      `document_file_restore` with before and after and the reason. The step-up is asked by the service.
--   2. recycle_bin_sites_json(): System Admin only. The sites hidden by a merge (merged_into_site_id set) inside the same retention window of merged_at, newest first, at most 500, with the
--      site that was kept. Read only: a merge re-points the data of the duplicate, so it cannot be undone from here.

CREATE OR REPLACE FUNCTION admin_restore_document_file(p_file uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer; f public.document_files%ROWTYPE; s public.document_slots%ROWTYPE; cur int; minf int; maxf int; newstatus text; sp jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'recycle bin: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  days := coalesce((SELECT (value ->> 'retention_days')::integer FROM public.settings WHERE key = 'recycle_bin.settings'), 90);
  SELECT * INTO f FROM public.document_files WHERE id = p_file FOR UPDATE;
  IF NOT FOUND OR f.withdrawn_at IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No withdrawn file with this id.')); END IF;
  IF f.withdrawn_at < now() - make_interval(days => days) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The retention window of this file has passed.'));
  END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = f.slot_id FOR UPDATE;
  IF s.status::text IN ('in_review', 'not_required') OR (s.status::text = 'approved' AND s.inherited_at IS NULL) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A file cannot come back while the slot is under review or approved.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.document_files x WHERE x.file_group_id = f.file_group_id AND x.is_current AND x.id <> f.id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A newer version of this file is current.'));
  END IF;
  sp := public.doc_slot_spec(s.id);
  maxf := nullif(sp ->> 'max_files', '')::int;
  SELECT count(*) INTO cur FROM public.document_files x WHERE x.slot_id = s.id AND x.is_current;
  IF maxf IS NOT NULL AND cur >= maxf THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The slot already holds its maximum number of files.'));
  END IF;
  UPDATE public.document_files SET is_current = true, withdrawn_at = NULL, withdrawn_by = NULL WHERE id = f.id;
  cur := cur + 1;
  minf := greatest(coalesce((sp ->> 'min_files')::int, 1), 1);
  newstatus := CASE WHEN cur >= minf THEN 'uploaded' ELSE 'missing' END;
  UPDATE public.document_slots SET status = newstatus::public."DocStatus", inherited_at = NULL, updated_at = now() WHERE id = s.id;
  PERFORM public.log_audit_write('document_file_restore', 'document_file', f.id::text,
    jsonb_build_object('slot_id', s.id, 'slot_status', s.status, 'file_id', f.id, 'version', f.version, 'withdrawn_at', f.withdrawn_at),
    jsonb_build_object('slot_id', s.id, 'slot_status', newstatus, 'file_id', f.id, 'version', f.version), btrim(p_reason), s.site_id, s.region_id);
  RETURN jsonb_build_object('slot_status', newstatus, 'file_id', f.id);
END $$;

CREATE OR REPLACE FUNCTION recycle_bin_sites_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer; items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'recycle bin: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  days := coalesce((SELECT (value ->> 'retention_days')::integer FROM public.settings WHERE key = 'recycle_bin.settings'), 90);
  SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'merged_at' DESC), '[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object('id', d.id, 'site_code', d.site_code, 'name', d.name, 'name_ar', d.name_ar,
      'kept_site_id', k.id, 'kept_site_code', k.site_code, 'kept_name', k.name, 'kept_name_ar', k.name_ar,
      'merged_at', d.merged_at, 'merged_by', d.merged_by, 'merged_by_name', u.display_name) AS x
    FROM public.sites d
    JOIN public.sites k ON k.id = d.merged_into_site_id
    LEFT JOIN public.users u ON u.id = d.merged_by
    WHERE d.merged_into_site_id IS NOT NULL AND d.merged_at >= now() - make_interval(days => days)
    ORDER BY d.merged_at DESC LIMIT 500) q;
  RETURN jsonb_build_object('retention_days', days, 'items', items);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_restore_document_file(uuid,text)', 'recycle_bin_sites_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
