-- 202701021327_u22_generated_forms_slots: unification U-22 step 3, the generated forms of 0151 stored as slot files of their task slot.
-- Mirror: db/sql/202701021327_u22_generated_forms_slots.sql (kept identical to prisma/migrations/202701021327_u22_generated_forms_slots/migration.sql).
--
-- The generator stays as it is: lib_generate numbers the document, lib_generated_attach keeps the rendered html on the row.
-- New: the API stores the rendered bytes through the same storage door as every document (envelope, hash and scan of 0047) and calls
-- lib_generated_slot_file, which attaches the file to the task's slot of the form's document type (the slot the task snapshots at
-- open; created here when the form reached the task later). The slot file's id IS the library_generated_docs id, so the generated
-- file is found without a link column: it supersedes the older generated file of the slot and never touches an uploaded (signed)
-- file. Voiding the document withdraws its slot file (lib_generated_void). lib_generated_read also returns the storage key when a
-- slot file exists, so the download goes through the store; a document without a slot file keeps reading its row.
-- No blind copy of the old rows: their bytes sit only in library_generated_docs.html, so a copy has to go through the storage door
-- (the API), not SQL. Old documents keep reading from the row; new generations write both.
-- No grant, role or permission change: the new function is owned by sham_definer and executable by the application role like the
-- other lib_generated_* doors.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The slot file of a generated document (called by the API after the bytes are stored, in the same request as the attach)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION lib_generated_slot_file(p_id uuid, p_file jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.library_generated_docs%ROWTYPE; s public.document_slots%ROWTYPE; grp uuid; ver int; fid uuid; cur public.document_files%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO g FROM public.library_generated_docs WHERE id = p_id;
  IF NOT FOUND OR g.html IS NULL OR g.generated_by IS DISTINCT FROM public.app_actor() OR g.created_txid <> txid_current() THEN
    PERFORM public.lib_err('not_found', 'The document does not exist or its file was attached already.');
  END IF;
  IF p_file IS NULL OR jsonb_typeof(p_file) <> 'object' OR coalesce(p_file ->> 'storage_key', '') = '' THEN
    PERFORM public.lib_err('validation_failed', 'A stored file.', public.reg_err_item('/file', 'invalid', 'A stored file.'));
  END IF;
  SELECT * INTO s FROM public.document_slots x WHERE x.task_id = g.task_id AND x.doc_type_id = g.doc_type_id
    ORDER BY (x.candidate_label IS NOT NULL), x.id LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.document_slots (task_id, site_id, region_id, doc_type_id, status, doc_type_version_id, candidate_label)
    SELECT g.task_id, g.site_id, g.region_id, g.doc_type_id, 'missing'::public."DocStatus", v.id, NULL
    FROM public.document_types dt JOIN public.document_type_versions v ON v.doc_type_id = dt.id AND v.version_no = dt.published_version
    WHERE dt.id = g.doc_type_id
    RETURNING * INTO s;
    IF NOT FOUND THEN PERFORM public.lib_err('not_found', 'The form has no published document type.'); END IF;
  END IF;
  -- the generated file of the slot, if one is current: its id is the older document's id
  SELECT * INTO cur FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current
    AND EXISTS (SELECT 1 FROM public.library_generated_docs gd WHERE gd.id = f.id);
  grp := coalesce(cur.file_group_id, gen_random_uuid());
  ver := coalesce((SELECT max(f.version) FROM public.document_files f WHERE f.file_group_id = grp), 0) + 1;
  INSERT INTO public.document_files (id, slot_id, file_group_id, version, is_current, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by, uploaded_at, ext)
  VALUES (g.id, s.id, grp, ver, true,
    coalesce(nullif(p_file ->> 'original_name', ''), g.number || '.html'), coalesce(nullif(p_file ->> 'original_name', ''), g.number || '.html'), p_file ->> 'storage_key',
    coalesce(nullif(p_file ->> 'mime_type', ''), 'text/html'), coalesce((p_file ->> 'size_bytes')::bigint, 0), coalesce(nullif(p_file ->> 'sha256', ''), g.sha256, ''),
    public.app_actor(), now(), 'html');
  IF cur.id IS NOT NULL THEN UPDATE public.document_files SET is_current = false, superseded_by = g.id WHERE id = cur.id; END IF;
  UPDATE public.document_slots SET status = 'uploaded'::public."DocStatus", updated_at = now() WHERE id = s.id;
  PERFORM public.log_audit_write('library_document_slot_file', 'library_generated_doc', g.id::text, NULL,
    jsonb_build_object('slot_id', s.id, 'storage_key', p_file ->> 'storage_key', 'version', ver), NULL, g.site_id, g.region_id);
  RETURN public.lib_generated_json(p_id);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Void withdraws the slot file; the read returns the storage key when the file is in a slot (0151's functions, otherwise unchanged)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION lib_generated_void(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.library_generated_docs%ROWTYPE; before jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO g FROM public.library_generated_docs WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_check(g.region_id) THEN PERFORM public.lib_err('not_found', 'The document does not exist or is not visible to you.'); END IF;
  IF NOT (g.generated_by = public.app_actor() OR public.lib_can_generate(g.task_id) OR public.app_actor_is_system_admin()) THEN
    PERFORM public.lib_err('not_eligible_holder', 'Only the person who generated it, or a holder of the right to generate it, voids this document.');
  END IF;
  IF g.status = 'voided' THEN PERFORM public.lib_err('invalid_transition', 'The document is voided already.'); END IF;
  before := public.lib_generated_json(p_id);
  UPDATE public.library_generated_docs SET status = 'voided', void_reason = btrim(p_reason), voided_by = public.app_actor(), voided_at = clock_timestamp() WHERE id = p_id;
  -- 4035 (U-22): its slot file is withdrawn with it (a file is never deleted)
  UPDATE public.document_files SET is_current = false, withdrawn_at = now(), withdrawn_by = public.app_actor() WHERE id = g.id AND is_current;
  UPDATE public.document_slots s SET status = 'missing'::public."DocStatus", updated_at = now()
   WHERE s.task_id = g.task_id AND s.doc_type_id = g.doc_type_id AND NOT EXISTS (SELECT 1 FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current);
  res := public.lib_generated_json(p_id);
  PERFORM public.log_audit_write('library_document_void', 'library_generated_doc', g.id::text, before, res, btrim(p_reason), g.site_id, g.region_id);
  RETURN res;
END $$;

-- The file of a generated document (download, print or preview of the stored copy). Who: the region's download right (sites.documents download_documents),
-- the person who generated it, or anyone who may generate the document of its task. Every read writes an audit row.
-- 4035 (U-22): when the bytes sit in a slot file, the storage key comes back too and the API serves the file from the store.
CREATE OR REPLACE FUNCTION lib_generated_read(p_id uuid, p_purpose text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.library_generated_docs%ROWTYPE; regs int[]; ok boolean; v_name text; f public.document_files%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO g FROM public.library_generated_docs WHERE id = p_id;
  IF NOT FOUND OR NOT public.app_region_check(g.region_id) OR g.html IS NULL THEN PERFORM public.lib_err('not_found', 'The document does not exist or is not visible to you.'); END IF;
  regs := public.wf_actor_regions('sites.documents', 'download_documents'::"PermissionAction");
  ok := regs IS NULL OR g.region_id = ANY (regs) OR g.generated_by = public.app_actor() OR public.lib_can_generate(g.task_id);
  IF NOT ok THEN PERFORM public.lib_err('action_forbidden', 'You may not download documents of this region.'); END IF;
  v_name := regexp_replace((SELECT s.site_code FROM public.sites s WHERE s.id = g.site_id) || '_' || g.number, '[^A-Za-z0-9_.-]', '-', 'g') || '.html';
  SELECT * INTO f FROM public.document_files x WHERE x.id = g.id AND x.is_current;
  PERFORM public.log_audit_write('library_document_download', 'library_generated_doc', g.id::text, NULL,
    jsonb_build_object('number', g.number, 'purpose', p_purpose, 'download_name', v_name, 'sha256', g.sha256, 'status', g.status), NULL, g.site_id, g.region_id);
  RETURN jsonb_build_object('html', CASE WHEN f.id IS NULL THEN g.html END, 'download_name', v_name, 'number', g.number, 'status', g.status, 'sha256', g.sha256,
    'storage_key', f.storage_key, 'mime_type', f.mime_type, 'size_bytes', f.size_bytes);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Ownership and rights (no grant, role or permission change)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['lib_generated_slot_file(uuid,jsonb)', 'lib_generated_void(uuid,text)', 'lib_generated_read(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY['lib_generated_slot_file(uuid,jsonb)', 'lib_generated_void(uuid,text)', 'lib_generated_read(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;
