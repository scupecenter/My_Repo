-- 202701021326_u22_company_document_slots: unification U-22 step 2, the company documents of 0744 onto document slots.
-- Mirror: db/sql/202701021326_u22_company_document_slots.sql (kept identical to prisma/migrations/202701021326_u22_company_document_slots/migration.sql).
--
-- What this adds.
--   1. A third owner of a document slot: a company (external_parties). document_slots.party_id; the one-owner check widened to
--      "at most one of task, register record, daily plan row, status update, party"; a party slot is global (no site, no region), so the
--      global check of 0056 now also allows the party owner. The slot id IS the company_documents id: the link needs no column and the
--      copy below runs once per document row.
--   2. A placement kind party on document_type_placements (enum value + party_type_code -> company_document_types.code), and for each
--      company document type a mirror document type (code 'company_' || code, version 1, one placement). The mirror carries the slot
--      rules (formats, size 25 MB as the company door of 0745, one current file); the compliance rules (required_for, lead_days) stay
--      on company_document_types.
--   3. The copy: one slot per company document (status uploaded/missing, valid_to = expires_on, candidate_label = title) and one
--      current document_files row for each stored file, in its own file group. Nothing is deleted; company_documents keeps every column
--      (doc_number, issued_on, notes, rev have no slot field) and stays the record; the slot is the file door.
--   4. Dual write: company_document_save keeps the slot and its file in step (u22_company_document_slot_sync; a new file is a new
--      version of the slot's file group, the older one superseded, never deleted).
--   5. The read switch: settings key 'u22.company_documents' {file_from: 'row' | 'slots'} (default row), a guarded key like
--      imports.match (0931), changed only through admin_set_u22_company_documents_read (System Admin or an all-regions delegate of
--      settings edit, a reason, If-Match, audited). company_documents_list and company_document_file read the file facts from the
--      slot's current file when the switch is 'slots'; the document's own fields always come from the row.
--   6. doc_slot_owner_for_write and doc_slot_audit learn the party owner: any signed-in actor may attach or withdraw (the rule of
--      company_document_save, 0744), audited as company_document.
-- No grant, role or permission change: the new functions are owned by sham_definer; the read switch functions are executable by the
-- application role like the imports.match pair of 0931.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The party owner of a slot
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE document_slots ADD COLUMN IF NOT EXISTS party_id uuid REFERENCES external_parties (id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE document_slots DROP CONSTRAINT IF EXISTS document_slots_one_owner;
ALTER TABLE document_slots ADD CONSTRAINT document_slots_one_owner CHECK (num_nonnulls(task_id, register_entity_id, daily_plan_row_id, status_update_id, party_id) <= 1);
ALTER TABLE document_slots DROP CONSTRAINT IF EXISTS document_slots_global_check;
ALTER TABLE document_slots ADD CONSTRAINT document_slots_global_check CHECK (
  (is_global AND site_id IS NULL AND region_id IS NULL AND task_id IS NULL AND num_nonnulls(register_entity_id, party_id) = 1)
  OR (NOT is_global AND site_id IS NOT NULL AND region_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS document_slots_party_idx ON document_slots (party_id, status) WHERE party_id IS NOT NULL;

ALTER TYPE "DocPlacementKind" ADD VALUE IF NOT EXISTS 'party';
ALTER TABLE document_type_placements ADD COLUMN IF NOT EXISTS party_type_code text REFERENCES company_document_types (code) ON UPDATE CASCADE;
ALTER TABLE document_type_placements DROP CONSTRAINT IF EXISTS document_type_placements_party_type_check;
ALTER TABLE document_type_placements ADD CONSTRAINT document_type_placements_party_type_check CHECK ((party_type_code IS NULL) = (kind <> 'party'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The slot mirror of a company document type (created on demand, so a type added later in Settings is mirrored on first use)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION u22_company_doc_type_ensure(p_code text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.company_document_types%ROWTYPE; did uuid; c text := 'company_' || p_code;
BEGIN
  SELECT * INTO t FROM public.company_document_types WHERE code = p_code;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No company document type has the code ' || coalesce(p_code, '') || '.')); END IF;
  INSERT INTO public.document_types (code, name_en, name_ar, is_mandatory, formats, max_size_mb, min_files, max_files, has_expiry, expiry_field, is_active, version, created_at, updated_at)
  VALUES (c, t.label_en, t.label_ar, false, ARRAY['pdf', 'jpg', 'jpeg', 'png']::text[], 25, 1, 1, t.has_expiry, CASE WHEN t.has_expiry THEN 'expires_on' END, t.is_active, 1, now(), now())
  ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, has_expiry = EXCLUDED.has_expiry,
    expiry_field = EXCLUDED.expiry_field, is_active = EXCLUDED.is_active, updated_at = now()
  RETURNING id INTO did;
  INSERT INTO public.document_type_placements (doc_type_id, kind, party_type_code)
  SELECT did, 'party', t.code
  WHERE NOT EXISTS (SELECT 1 FROM public.document_type_placements p WHERE p.doc_type_id = did AND p.kind = 'party');
  INSERT INTO public.document_type_versions (doc_type_id, version_no, spec, is_mandatory, is_active, apply_to, reason, published_at)
  SELECT did, 1, jsonb_build_object(
      'kind', 'scanned_document', 'form_kind', NULL, 'name_en', t.label_en, 'name_ar', t.label_ar,
      'placements', jsonb_build_array(jsonb_build_object('target', 'party', 'ref', t.code)),
      'mandatory', false, 'condition_rule', NULL, 'formats', to_jsonb(ARRAY['pdf', 'jpg', 'jpeg', 'png']::text[]),
      'max_size_mb', 25, 'min_files', 1, 'max_files', 1, 'photo_rules', NULL, 'expiry_tracked', t.has_expiry,
      'blank_form_file_id', NULL, 'is_active', t.is_active),
    false, t.is_active, 'new_only', 'U-22 (4034): the slot mirror of the company document type.', now()
  WHERE NOT EXISTS (SELECT 1 FROM public.document_type_versions v WHERE v.doc_type_id = did AND v.version_no = 1);
  UPDATE public.document_types SET published_version = 1 WHERE id = did AND published_version < 1;
  RETURN did;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The slot of one company document (the dual write of company_document_save; the slot id is the document id)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION u22_company_document_slot_sync(d public.company_documents, p_actor uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE did uuid := public.u22_company_doc_type_ensure(d.type_code); vid uuid; grp uuid; ver int; cur public.document_files%ROWTYPE; fid uuid;
BEGIN
  SELECT v.id INTO vid FROM public.document_type_versions v WHERE v.doc_type_id = did AND v.version_no = 1;
  INSERT INTO public.document_slots (id, party_id, site_id, region_id, is_global, doc_type_id, doc_type_version_id, status, valid_to, candidate_label, created_at, updated_at)
  VALUES (d.id, d.party_id, NULL, NULL, true, did, vid, 'missing'::public."DocStatus", d.expires_on, d.title, d.created_at, d.updated_at)
  ON CONFLICT (id) DO UPDATE SET party_id = EXCLUDED.party_id, doc_type_id = EXCLUDED.doc_type_id, doc_type_version_id = EXCLUDED.doc_type_version_id,
    valid_to = EXCLUDED.valid_to, candidate_label = EXCLUDED.candidate_label, updated_at = now();
  IF d.storage_key IS NULL THEN RETURN; END IF;
  SELECT * INTO cur FROM public.document_files f WHERE f.slot_id = d.id AND f.is_current;
  IF FOUND AND cur.storage_key = d.storage_key THEN RETURN; END IF;
  grp := coalesce(cur.file_group_id, gen_random_uuid());
  ver := coalesce((SELECT max(f.version) FROM public.document_files f WHERE f.file_group_id = grp), 0) + 1;
  INSERT INTO public.document_files (slot_id, file_group_id, version, is_current, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by, uploaded_at, ext)
  VALUES (d.id, grp, ver, true, coalesce(nullif(d.original_name, ''), 'file'), coalesce(nullif(d.original_name, ''), 'file'), d.storage_key,
    coalesce(nullif(d.mime_type, ''), 'application/octet-stream'), coalesce(d.size_bytes, 0), coalesce(nullif(d.sha256, ''), ''),
    coalesce(d.created_by, p_actor), coalesce(d.updated_at, now()), nullif(lower(substring(coalesce(d.original_name, '') from '\.([A-Za-z0-9]{1,10})$')), ''))
  RETURNING id INTO fid;
  IF cur.id IS NOT NULL THEN UPDATE public.document_files SET is_current = false, superseded_by = fid WHERE id = cur.id; END IF;
  UPDATE public.document_slots SET status = 'uploaded'::public."DocStatus", updated_at = now() WHERE id = d.id;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The copy (runs once per row: the slot id is the document id). company_documents keeps every column; nothing is deleted.
--    A file whose row names no uploader is charged to the first user, as a seed write is.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT t.code FROM public.company_document_types t LOOP
    PERFORM public.u22_company_doc_type_ensure(c);
  END LOOP;
END $$;
INSERT INTO public.document_slots (id, party_id, site_id, region_id, is_global, doc_type_id, doc_type_version_id, status, valid_to, candidate_label, created_at, updated_at)
SELECT d.id, d.party_id, NULL, NULL, true, dt.id, v.id,
  CASE WHEN d.storage_key IS NOT NULL THEN 'uploaded'::public."DocStatus" ELSE 'missing'::public."DocStatus" END,
  d.expires_on, d.title, d.created_at, d.updated_at
FROM public.company_documents d
JOIN public.document_types dt ON dt.code = 'company_' || d.type_code
JOIN public.document_type_versions v ON v.doc_type_id = dt.id AND v.version_no = 1
WHERE NOT EXISTS (SELECT 1 FROM public.document_slots s WHERE s.id = d.id);
INSERT INTO public.document_files (slot_id, file_group_id, version, is_current, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by, uploaded_at, ext)
SELECT d.id, gen_random_uuid(), 1, true,
  coalesce(nullif(d.original_name, ''), 'file'), coalesce(nullif(d.original_name, ''), 'file'), d.storage_key,
  coalesce(nullif(d.mime_type, ''), 'application/octet-stream'), coalesce(d.size_bytes, 0), coalesce(nullif(d.sha256, ''), ''),
  coalesce(d.created_by, (SELECT u.id FROM public.users u ORDER BY u.created_at, u.id LIMIT 1)),
  d.updated_at, nullif(lower(substring(coalesce(d.original_name, '') from '\.([A-Za-z0-9]{1,10})$')), '')
FROM public.company_documents d
WHERE d.storage_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.document_files f WHERE f.slot_id = d.id);

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The read switch (a guarded settings key, the pattern of imports.match in 0931; the row is inserted before the triggers)
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;
INSERT INTO settings (key, value, description, updated_at)
VALUES ('u22.company_documents', '{"file_from": "row"}'::jsonb,
        'U-22 (4034): where the file facts of a company document are read from, its row of 0744 (row) or its document slot (slots). Changed only through admin_set_u22_company_documents_read.', now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_u22_company_documents ON settings;
DROP TRIGGER IF EXISTS b_settings_u22_company_documents_update ON settings;
DROP TRIGGER IF EXISTS b_settings_u22_company_documents_delete ON settings;
CREATE TRIGGER b_settings_u22_company_documents BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'u22.company_documents') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_u22_company_documents_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'u22.company_documents' OR NEW.key = 'u22.company_documents') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_u22_company_documents_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'u22.company_documents') EXECUTE FUNCTION settings_guarded_keys();

-- The source in force; a missing or wrong value reads as 'row'.
CREATE OR REPLACE FUNCTION u22_company_documents_file_from() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'u22.company_documents';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object' AND v ->> 'file_from' = 'slots' THEN RETURN 'slots'; END IF;
  RETURN 'row';
END $$;

CREATE OR REPLACE FUNCTION u22_company_documents_read_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'u22.company_documents';
  RETURN jsonb_build_object('file_from', public.u22_company_documents_file_from(),
    'defaults', jsonb_build_object('file_from', 'row'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('u22.company_documents'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_u22_company_documents_read(p_file_from text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_file_from IS NULL OR p_file_from NOT IN ('row', 'slots') THEN errs := errs || public.reg_err_item('/file_from', 'invalid', 'row or slots.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('u22.company_documents', '{"file_from": "row"}'::jsonb,
          'U-22 (4034): where the file facts of a company document are read from, its row of 0744 (row) or its document slot (slots). Changed only through admin_set_u22_company_documents_read.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'u22.company_documents' FOR UPDATE;
  cur := public.u22_company_documents_read_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('file_from', p_file_from), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'u22.company_documents';
  res := public.u22_company_documents_read_json();
  PERFORM public.log_audit_write('u22_company_documents_read_update', 'setting', 'u22.company_documents',
    cur - 'updated_at' - 'updated_by' - 'version' - 'can_edit', res - 'updated_at' - 'updated_by' - 'version' - 'can_edit', btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The reads follow the switch (the document's own fields always from the row; the file facts from the slot's current file
--    when the switch is 'slots'). company_document_json keeps its shape; the slot read adds slot_status and file_version.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION company_document_slot_json(d public.company_documents, s public.document_slots, f public.document_files) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', d.id, 'party_id', d.party_id, 'type_code', d.type_code,
    'type_label_en', (SELECT t.label_en FROM public.company_document_types t WHERE t.code = d.type_code),
    'type_label_ar', (SELECT t.label_ar FROM public.company_document_types t WHERE t.code = d.type_code),
    'title', d.title, 'doc_number', d.doc_number, 'issued_on', d.issued_on, 'expires_on', d.expires_on, 'notes', d.notes,
    'has_file', f.id IS NOT NULL, 'original_name', f.original_name, 'mime_type', f.mime_type, 'size_bytes', f.size_bytes,
    'slot_status', s.status, 'file_version', f.version,
    'status', public.company_doc_status(d.expires_on, (SELECT t.lead_days FROM public.company_document_types t WHERE t.code = d.type_code)),
    'is_active', d.is_active, 'version', d.rev, 'updated_at', d.updated_at)
$$;

CREATE OR REPLACE FUNCTION company_documents_list(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = p_party) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  IF public.u22_company_documents_file_from() = 'slots' THEN
    RETURN coalesce((SELECT jsonb_agg(public.company_document_slot_json(d, s, f) ORDER BY d.is_active DESC, d.type_code, d.expires_on DESC NULLS FIRST, d.id)
      FROM public.company_documents d
      LEFT JOIN public.document_slots s ON s.id = d.id
      LEFT JOIN public.document_files f ON f.slot_id = s.id AND f.is_current
      WHERE d.party_id = p_party), '[]'::jsonb);
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.company_document_json(d) ORDER BY d.is_active DESC, d.type_code, d.expires_on DESC NULLS FIRST, d.id) FROM public.company_documents d WHERE d.party_id = p_party), '[]'::jsonb);
END $$;

-- The stored file of one document (for the download): the key and the file facts. The API checks the module right before calling it.
CREATE OR REPLACE FUNCTION company_document_file(p_party uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.company_documents%ROWTYPE; f public.document_files%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.company_documents x WHERE x.id = p_id AND x.party_id = p_party;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document has no file.')); END IF;
  IF public.u22_company_documents_file_from() = 'slots' THEN
    SELECT * INTO f FROM public.document_files x WHERE x.slot_id = d.id AND x.is_current;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document has no file.')); END IF;
    PERFORM public.log_audit_write('company_document_download', 'company_document', d.id::text, NULL,
      jsonb_build_object('party_id', d.party_id, 'original_name', f.original_name, 'size_bytes', f.size_bytes, 'sha256', f.sha256), NULL);
    RETURN jsonb_build_object('storage_key', f.storage_key, 'original_name', f.original_name, 'mime_type', f.mime_type, 'size_bytes', f.size_bytes);
  END IF;
  IF d.storage_key IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document has no file.')); END IF;
  PERFORM public.log_audit_write('company_document_download', 'company_document', d.id::text, NULL,
    jsonb_build_object('party_id', d.party_id, 'original_name', d.original_name, 'size_bytes', d.size_bytes, 'sha256', d.sha256), NULL);
  RETURN jsonb_build_object('storage_key', d.storage_key, 'original_name', d.original_name, 'mime_type', d.mime_type, 'size_bytes', d.size_bytes);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The dual write, and the party owner in the slot write door (0746's functions, the party branch added; the rest unchanged)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION company_document_save(p_party uuid, p_id uuid, p jsonb, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); o public.company_documents%ROWTYPE; n public.company_documents%ROWTYPE; errs jsonb := '[]'::jsonb; k text; f jsonb := p -> 'file';
  tc text; iss date; exp date; act boolean; hasexp boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties x WHERE x.id = p_party) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF NOT (k = ANY (ARRAY['type_code', 'title', 'doc_number', 'issued_on', 'expires_on', 'notes', 'is_active', 'file'])) THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF p_id IS NOT NULL THEN
    SELECT * INTO o FROM public.company_documents WHERE id = p_id AND party_id = p_party FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document does not exist.')); END IF;
    IF p_version IS NOT NULL AND p_version <> o.rev THEN PERFORM public.wf_err('precondition_failed'); END IF;
  END IF;
  tc := CASE WHEN p ? 'type_code' THEN p ->> 'type_code' ELSE o.type_code END;
  BEGIN
    iss := CASE WHEN p ? 'issued_on' THEN nullif(p ->> 'issued_on', '')::date ELSE o.issued_on END;
    exp := CASE WHEN p ? 'expires_on' THEN nullif(p ->> 'expires_on', '')::date ELSE o.expires_on END;
  EXCEPTION WHEN others THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/expires_on', 'invalid', 'A date as YYYY-MM-DD.')));
  END;
  act := coalesce((p ->> 'is_active')::boolean, o.is_active, true);
  SELECT t.has_expiry INTO hasexp FROM public.company_document_types t WHERE t.code = tc AND (t.is_active OR tc IS NOT DISTINCT FROM o.type_code);
  IF NOT FOUND THEN errs := errs || public.reg_err_item('/type_code', 'unknown_type', 'Choose a document type of Settings > Contractors > Documents.'); END IF;
  IF iss IS NOT NULL AND exp IS NOT NULL AND exp < iss THEN errs := errs || public.reg_err_item('/expires_on', 'before_issue', 'The expiry cannot be before the issue date.'); END IF;
  IF p ? 'title' AND char_length(coalesce(p ->> 'title', '')) > 160 THEN errs := errs || public.reg_err_item('/title', 'too_long', 'At most 160 characters.'); END IF;
  IF p ? 'doc_number' AND char_length(coalesce(p ->> 'doc_number', '')) > 80 THEN errs := errs || public.reg_err_item('/doc_number', 'too_long', 'At most 80 characters.'); END IF;
  IF p ? 'notes' AND char_length(coalesce(p ->> 'notes', '')) > 2000 THEN errs := errs || public.reg_err_item('/notes', 'too_long', 'At most 2000 characters.'); END IF;
  IF f IS NOT NULL AND (jsonb_typeof(f) <> 'object' OR coalesce(f ->> 'storage_key', '') = '') THEN errs := errs || public.reg_err_item('/file', 'invalid', 'A stored file.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.company_documents (party_id, type_code, title, doc_number, issued_on, expires_on, notes, storage_key, original_name, mime_type, size_bytes, sha256, is_active, created_by)
    VALUES (p_party, tc, nullif(btrim(coalesce(p ->> 'title', '')), ''), nullif(btrim(coalesce(p ->> 'doc_number', '')), ''), iss, exp, nullif(btrim(coalesce(p ->> 'notes', '')), ''),
            f ->> 'storage_key', f ->> 'original_name', f ->> 'mime_type', (f ->> 'size_bytes')::bigint, f ->> 'sha256', act, a) RETURNING * INTO n;
    PERFORM public.log_audit_write('company_document_save', 'company_document', n.id::text, NULL, public.company_document_json(n), NULL);
  ELSE
    UPDATE public.company_documents SET type_code = tc,
      title = CASE WHEN p ? 'title' THEN nullif(btrim(coalesce(p ->> 'title', '')), '') ELSE o.title END,
      doc_number = CASE WHEN p ? 'doc_number' THEN nullif(btrim(coalesce(p ->> 'doc_number', '')), '') ELSE o.doc_number END,
      issued_on = iss, expires_on = exp,
      notes = CASE WHEN p ? 'notes' THEN nullif(btrim(coalesce(p ->> 'notes', '')), '') ELSE o.notes END,
      storage_key = coalesce(f ->> 'storage_key', o.storage_key), original_name = CASE WHEN f IS NOT NULL THEN f ->> 'original_name' ELSE o.original_name END,
      mime_type = CASE WHEN f IS NOT NULL THEN f ->> 'mime_type' ELSE o.mime_type END, size_bytes = CASE WHEN f IS NOT NULL THEN (f ->> 'size_bytes')::bigint ELSE o.size_bytes END,
      sha256 = CASE WHEN f IS NOT NULL THEN f ->> 'sha256' ELSE o.sha256 END, is_active = act, rev = o.rev + 1, updated_at = now() WHERE id = p_id RETURNING * INTO n;
    PERFORM public.log_audit_write('company_document_save', 'company_document', n.id::text, public.company_document_json(o), public.company_document_json(n), NULL);
  END IF;
  PERFORM public.u22_company_document_slot_sync(n, a);
  RETURN public.company_document_json(n);
END $$;

CREATE OR REPLACE FUNCTION doc_slot_owner_for_write(p_slot public.document_slots, p_actor uuid, p_verb text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; r public.register_records%ROWTYPE;
BEGIN
  IF p_slot.task_id IS NOT NULL THEN
    t := public.wf_lock_task(p_slot.task_id, NULL);
    IF t.state NOT IN ('open', 'entry') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Documents can be ' || p_verb || ' only while the task is pending or ongoing (it is ' || t.state::text || ').'));
    END IF;
    PERFORM public.wf_require_grant(t.region_id, 'edit');
    PERFORM public.wf_require_actor(t.id, 'entry', p_actor);
    RETURN jsonb_build_object('kind', 'task', 'id', t.id);
  END IF;
  -- 4034 (U-22): a slot of a company. Any signed-in actor may attach or withdraw, the rule of company_document_save (0744).
  IF p_slot.party_id IS NOT NULL THEN
    IF p_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.external_parties x WHERE x.id = p_slot.party_id) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.'));
    END IF;
    RETURN jsonb_build_object('kind', 'party', 'id', p_slot.party_id);
  END IF;
  IF p_slot.register_entity_id IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This slot belongs to no task, no register record and no company.'));
  END IF;
  SELECT * INTO r FROM public.register_records WHERE entity_id = p_slot.register_entity_id AND state IN ('entry', 'in_review', 'in_approval') ORDER BY version_no DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR r.state <> 'entry' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Documents can be ' || p_verb || ' only while a version of the record is in Data Entry (start a new version of an approved record).'));
  END IF;
  r := public.reg_lock(r.id, NULL);
  PERFORM public.reg_require_grant(r.register_key, r.region_id, 'edit');
  PERFORM public.reg_require_actor(r.id, 'entry', p_actor);
  RETURN jsonb_build_object('kind', 'register_record', 'id', r.id);
END $$;

CREATE OR REPLACE FUNCTION doc_slot_audit(p_owner jsonb, p_action text, p_before jsonb, p_after jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_owner ->> 'kind' = 'task' THEN
    PERFORM public.wf_audit(p_action, (p_owner ->> 'id')::uuid, p_before, p_after, NULL);
  ELSIF p_owner ->> 'kind' = 'daily_plan_row' THEN
    PERFORM public.log_audit_write('daily_plan.' || p_action, 'daily_plan', p_owner ->> 'plan_id', p_before,
      coalesce(p_after, '{}'::jsonb) || jsonb_build_object('plan_date', p_owner ->> 'plan_date'), NULL, (p_owner ->> 'site_id')::uuid, (p_owner ->> 'region_id')::int);
  ELSIF p_owner ->> 'kind' = 'status_update' THEN
    PERFORM public.log_audit_write('status_update.' || p_action, 'status_update', p_owner ->> 'id', p_before, p_after, NULL, (p_owner ->> 'site_id')::uuid, (p_owner ->> 'region_id')::int);
  ELSIF p_owner ->> 'kind' = 'party' THEN
    PERFORM public.log_audit_write(p_action, 'company_document', p_owner ->> 'id', p_before, p_after, NULL);
  ELSE
    PERFORM public.reg_audit(p_action, (p_owner ->> 'id')::uuid, p_before, p_after, NULL);
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Ownership and rights (no grant, role or permission change; the pattern of 0931)
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT ON company_document_types, external_parties, users TO sham_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'u22_company_doc_type_ensure(text)', 'u22_company_document_slot_sync(company_documents,uuid)',
    'u22_company_documents_file_from()', 'u22_company_documents_read_json()', 'admin_set_u22_company_documents_read(text,text,integer)',
    'company_document_slot_json(company_documents,document_slots,document_files)', 'company_documents_list(uuid)', 'company_document_file(uuid,uuid)',
    'company_document_save(uuid,uuid,jsonb,integer)', 'doc_slot_owner_for_write(document_slots,uuid,text)', 'doc_slot_audit(jsonb,text,jsonb,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY['company_documents_list(uuid)', 'company_document_file(uuid,uuid)', 'company_document_save(uuid,uuid,jsonb,integer)',
      'u22_company_documents_read_json()', 'admin_set_u22_company_documents_read(text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;
