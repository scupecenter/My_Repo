-- 202701021310_u22_snag_photo_slots: unification U-22 step 4, the snag photos of 0046/0047 onto document slots (spec docs/specs/u22-documents-unification.md).
-- Mirror: db/sql/202701021310_u22_snag_photo_slots.sql (kept identical to prisma/migrations/202701021310_u22_snag_photo_slots/migration.sql).
--
-- What this adds.
--   1. A mirror document type per (snag type, shot type), code 'snagphoto_<type code>_<shot slug>', one published version, one qc
--      placement, created on demand so a type or a shot added later in Settings is mirrored on first use.
--   2. A slot per (snag, shot type): no new owner column (the one-owner check of 0472 already allows zero owners); the slot carries the
--      snag's site and region and names its snag and shot in candidate_label as 'snag:<snag id>:<shot type>'. A partial unique index on
--      (doc_type_id, candidate_label) for the 'snag:%' labels keeps one slot per pair.
--   3. One document_files row per photo: the file id IS the snag_photos id, one file group per photo, version 1. is_current mirrors
--      "counts as evidence" (not rejected, evidence accepted); withdraw mirrors withdrawn_at/withdrawn_by. capture_date is the EXIF
--      date. Nothing is deleted; snag_photos keeps every column (GPS, geofence, stamp, review and evidence state have no slot field)
--      and stays the record; the slot is the file door.
--   4. Dual write by trigger: z_u22_snag_photo_slot mirrors every insert and every update the guard of 0055 allows (withdraw, reject,
--      evidence decision) into the slot, so every present and future writer is covered without patching the flow functions.
--   5. The read switch: settings key 'u22.snag_photos' {file_from: 'row' | 'slots'} (default row), a guarded key like imports.match
--      (0931), changed only through admin_set_u22_snag_photos_read (settings admin, a reason, If-Match, audited). The blocking-photo
--      counts (qc_snag_snap and the submit check of qc_transition_snag) count the slot files when the switch is 'slots': a current,
--      not withdrawn file per accepted, not rejected photo.
-- No grant, role or permission change: the new functions are owned by sham_definer; the read switch pair is executable by the
-- application role like the imports.match pair of 0931.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The mirror document type of a (snag type, shot type)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION u22_snag_doc_type_ensure(p_snag_type uuid, p_shot text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.snag_types%ROWTYPE; did uuid; slug text := lower(regexp_replace(coalesce(p_shot, 'photo'), '[^A-Za-z0-9]+', '_', 'g')); c text;
BEGIN
  SELECT * INTO t FROM public.snag_types WHERE id = p_snag_type;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No snag type has this id.')); END IF;
  c := 'snagphoto_' || t.code || '_' || slug;
  INSERT INTO public.document_types (code, name_en, name_ar, is_mandatory, formats, max_size_mb, min_files, max_files, has_expiry, expiry_field, is_active, version, created_at, updated_at)
  VALUES (c, t.name_en || ' - ' || p_shot, t.name_ar || ' - ' || p_shot, false, t.formats, t.max_size_mb, 0, 50, false, NULL, t.is_active, 1, now(), now())
  ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, formats = EXCLUDED.formats,
    max_size_mb = EXCLUDED.max_size_mb, is_active = EXCLUDED.is_active, updated_at = now()
  RETURNING id INTO did;
  INSERT INTO public.document_type_placements (doc_type_id, kind, snag_type_id)
  SELECT did, 'qc', t.id
  WHERE NOT EXISTS (SELECT 1 FROM public.document_type_placements p WHERE p.doc_type_id = did AND p.kind = 'qc');
  INSERT INTO public.document_type_versions (doc_type_id, version_no, spec, is_mandatory, is_active, apply_to, reason, published_at)
  SELECT did, 1, jsonb_build_object(
      'kind', 'photo', 'form_kind', NULL, 'name_en', t.name_en || ' - ' || p_shot, 'name_ar', t.name_ar || ' - ' || p_shot,
      'placements', jsonb_build_array(jsonb_build_object('target', 'qc', 'ref', t.code)),
      'mandatory', false, 'condition_rule', NULL, 'formats', to_jsonb(t.formats),
      'max_size_mb', t.max_size_mb, 'min_files', 0, 'max_files', 50, 'photo_rules', NULL, 'expiry_tracked', false,
      'blank_form_file_id', NULL, 'is_active', t.is_active),
    false, t.is_active, 'new_only', 'U-22 (4480): the slot mirror of a snag photo shot type.', now()
  WHERE NOT EXISTS (SELECT 1 FROM public.document_type_versions v WHERE v.doc_type_id = did AND v.version_no = 1);
  UPDATE public.document_types SET published_version = 1 WHERE id = did AND published_version < 1;
  RETURN did;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The slot of one (snag, shot type) and its unique label
-- ---------------------------------------------------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS document_slots_snag_label ON document_slots (doc_type_id, candidate_label) WHERE candidate_label LIKE 'snag:%';

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The dual write (trigger on snag_photos; the file id is the photo id)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION u22_snag_photo_slot_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.snags%ROWTYPE; did uuid; sid uuid; lbl text; shot text := coalesce(nullif(btrim(coalesce(NEW.shot_type, '')), ''), 'photo');
        nm text;
BEGIN
  SELECT * INTO s FROM public.snags WHERE id = NEW.snag_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  did := public.u22_snag_doc_type_ensure(s.snag_type_id, shot);
  lbl := 'snag:' || NEW.snag_id::text || ':' || shot;
  SELECT sl.id INTO sid FROM public.document_slots sl WHERE sl.doc_type_id = did AND sl.candidate_label = lbl;
  IF sid IS NULL THEN
    INSERT INTO public.document_slots (site_id, region_id, is_global, doc_type_id, doc_type_version_id, status, candidate_label, created_at, updated_at)
    SELECT s.site_id, s.region_id, false, did, v.id, 'uploaded'::public."DocStatus", lbl, NEW.uploaded_at, now()
    FROM public.document_type_versions v WHERE v.doc_type_id = did AND v.version_no = 1
    RETURNING id INTO sid;
  END IF;
  nm := coalesce(nullif(substring(NEW.storage_key from '[^/]+$'), ''), 'photo');
  INSERT INTO public.document_files (id, slot_id, file_group_id, version, is_current, original_name, stored_name, storage_key, mime_type, size_bytes, sha256,
                                     uploaded_by, uploaded_at, ext, capture_date, unknown_capture_date, withdrawn_at, withdrawn_by)
  VALUES (NEW.id, sid, NEW.id, 1, (NEW.rejected_at IS NULL AND NEW.evidence_status = 'accepted'), nm, nm, NEW.storage_key, NEW.mime_type, NEW.size_bytes, NEW.sha256,
          NEW.uploaded_by, NEW.uploaded_at, NEW.ext, NEW.exif_date, NEW.unknown_capture_date, NEW.withdrawn_at, NEW.withdrawn_by)
  ON CONFLICT (id) DO UPDATE SET is_current = EXCLUDED.is_current, withdrawn_at = EXCLUDED.withdrawn_at, withdrawn_by = EXCLUDED.withdrawn_by;
  UPDATE public.document_slots SET status = 'uploaded'::public."DocStatus", updated_at = now() WHERE id = sid;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_u22_snag_photo_slot ON snag_photos;
CREATE TRIGGER z_u22_snag_photo_slot AFTER INSERT OR UPDATE ON snag_photos FOR EACH ROW EXECUTE FUNCTION u22_snag_photo_slot_sync();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The copy (runs once per row: the file id is the photo id). snag_photos keeps every column; nothing is deleted.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT s.snag_type_id, coalesce(nullif(btrim(p.shot_type), ''), 'photo') AS shot
             FROM public.snag_photos p JOIN public.snags s ON s.id = p.snag_id LOOP
    PERFORM public.u22_snag_doc_type_ensure(r.snag_type_id, r.shot);
  END LOOP;
END $$;
INSERT INTO public.document_slots (site_id, region_id, is_global, doc_type_id, doc_type_version_id, status, candidate_label, created_at, updated_at)
SELECT s.site_id, s.region_id, false, dt.id, v.id, 'uploaded'::public."DocStatus",
       'snag:' || s.id::text || ':' || coalesce(nullif(btrim(p.shot_type), ''), 'photo'), min(p.uploaded_at), now()
FROM public.snag_photos p
JOIN public.snags s ON s.id = p.snag_id
JOIN public.snag_types st ON st.id = s.snag_type_id
JOIN public.document_types dt ON dt.code = 'snagphoto_' || st.code || '_' || lower(regexp_replace(coalesce(nullif(btrim(p.shot_type), ''), 'photo'), '[^A-Za-z0-9]+', '_', 'g'))
JOIN public.document_type_versions v ON v.doc_type_id = dt.id AND v.version_no = 1
WHERE NOT EXISTS (SELECT 1 FROM public.document_slots sl WHERE sl.doc_type_id = dt.id
                    AND sl.candidate_label = 'snag:' || s.id::text || ':' || coalesce(nullif(btrim(p.shot_type), ''), 'photo'))
GROUP BY s.id, s.site_id, s.region_id, dt.id, v.id, coalesce(nullif(btrim(p.shot_type), ''), 'photo');
INSERT INTO public.document_files (id, slot_id, file_group_id, version, is_current, original_name, stored_name, storage_key, mime_type, size_bytes, sha256,
                                   uploaded_by, uploaded_at, ext, capture_date, unknown_capture_date, withdrawn_at, withdrawn_by)
SELECT p.id, sl.id, p.id, 1, (p.rejected_at IS NULL AND p.evidence_status = 'accepted'),
       coalesce(nullif(substring(p.storage_key from '[^/]+$'), ''), 'photo'), coalesce(nullif(substring(p.storage_key from '[^/]+$'), ''), 'photo'),
       p.storage_key, p.mime_type, p.size_bytes, p.sha256, p.uploaded_by, p.uploaded_at, p.ext, p.exif_date, p.unknown_capture_date, p.withdrawn_at, p.withdrawn_by
FROM public.snag_photos p
JOIN public.snags s ON s.id = p.snag_id
JOIN public.snag_types st ON st.id = s.snag_type_id
JOIN public.document_types dt ON dt.code = 'snagphoto_' || st.code || '_' || lower(regexp_replace(coalesce(nullif(btrim(p.shot_type), ''), 'photo'), '[^A-Za-z0-9]+', '_', 'g'))
JOIN public.document_slots sl ON sl.doc_type_id = dt.id AND sl.candidate_label = 'snag:' || s.id::text || ':' || coalesce(nullif(btrim(p.shot_type), ''), 'photo')
WHERE NOT EXISTS (SELECT 1 FROM public.document_files f WHERE f.id = p.id);

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The read switch (a guarded settings key, the pattern of imports.match in 0931; the row is inserted before the triggers)
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;
INSERT INTO settings (key, value, description, updated_at)
VALUES ('u22.snag_photos', '{"file_from": "row"}'::jsonb,
        'U-22 (4480): where the file facts and the blocking counts of a snag photo are read from, its row of 0046 (row) or its document slot files (slots). Changed only through admin_set_u22_snag_photos_read.', now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_u22_snag_photos ON settings;
DROP TRIGGER IF EXISTS b_settings_u22_snag_photos_update ON settings;
DROP TRIGGER IF EXISTS b_settings_u22_snag_photos_delete ON settings;
CREATE TRIGGER b_settings_u22_snag_photos BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'u22.snag_photos') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_u22_snag_photos_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'u22.snag_photos' OR NEW.key = 'u22.snag_photos') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_u22_snag_photos_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'u22.snag_photos') EXECUTE FUNCTION settings_guarded_keys();

-- The source in force; a missing or wrong value reads as 'row'.
CREATE OR REPLACE FUNCTION u22_snag_photos_file_from_unchecked() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'u22.snag_photos';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object' AND v ->> 'file_from' = 'slots' THEN RETURN 'slots'; END IF;
  RETURN 'row';
END $$;

-- The app door of u22_snag_photos_file_from_unchecked: a signed-in actor only. The slot-sync trigger, qc_snag_snap and the
-- qc_transition_snag patch below call the worker directly: they also run without a session.
CREATE OR REPLACE FUNCTION u22_snag_photos_file_from() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN public.u22_snag_photos_file_from_unchecked();
END $$;

CREATE OR REPLACE FUNCTION u22_snag_photos_read_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'u22.snag_photos';
  RETURN jsonb_build_object('file_from', public.u22_snag_photos_file_from_unchecked(),
    'defaults', jsonb_build_object('file_from', 'row'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('u22.snag_photos'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_u22_snag_photos_read(p_file_from text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_file_from IS NULL OR p_file_from NOT IN ('row', 'slots') THEN errs := errs || public.reg_err_item('/file_from', 'invalid', 'row or slots.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('u22.snag_photos', '{"file_from": "row"}'::jsonb,
          'U-22 (4480): where the file facts and the blocking counts of a snag photo are read from, its row of 0046 (row) or its document slot files (slots). Changed only through admin_set_u22_snag_photos_read.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'u22.snag_photos' FOR UPDATE;
  cur := public.u22_snag_photos_read_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('file_from', p_file_from), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'u22.snag_photos';
  res := public.u22_snag_photos_read_json();
  PERFORM public.log_audit_write('u22_snag_photos_read_update', 'setting', 'u22.snag_photos',
    cur - 'updated_at' - 'updated_by' - 'version' - 'can_edit', res - 'updated_at' - 'updated_by' - 'version' - 'can_edit', btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The blocking counts follow the switch. qc_snag_snap is redefined whole (its only definition is 0055); qc_transition_snag is
--    patched in place from its stored text (0364 pattern), so every later change of the flow is kept.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION qc_snag_snap(p_snag uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('status', s.status, 'scope', s.scope, 'title', s.title, 'description', s.description, 'task_id', s.task_id, 'snag_type_id', s.snag_type_id,
    'severity', s.severity, 'found_by', s.found_by, 'fixed_by', s.fixed_by, 'approved_by', s.approved_by, 'register_entity_id', s.register_entity_id,
    'return_count', s.return_count, 'pinned_to', s.ball_in_court_user_id, 'self_approval', s.self_approval, 'version', s.version, 'level_round', s.level_round,
    'photos', CASE WHEN public.u22_snag_photos_file_from_unchecked() = 'slots'
        THEN (SELECT count(*) FROM public.document_files f JOIN public.document_slots sl ON sl.id = f.slot_id
               WHERE sl.candidate_label LIKE 'snag:' || s.id::text || ':%' AND f.is_current AND f.withdrawn_at IS NULL)
        ELSE (SELECT count(*) FROM public.snag_photos p WHERE p.snag_id = s.id AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.evidence_status = 'accepted') END,
    'pending_evidence', (SELECT count(*) FROM public.snag_photos p WHERE p.snag_id = s.id AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.evidence_status = 'pending_evidence'))
  FROM public.snags s WHERE s.id = p_snag
$$;

DO $$
DECLARE f text; orig text := pg_get_functiondef('qc_transition_snag(uuid,integer,text,text,boolean,jsonb)'::regprocedure);
        old_count text := 'SELECT count(*) INTO n FROM public.snag_photos p WHERE p.snag_id = p_snag AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.evidence_status = ''accepted'';';
        new_count text := 'IF public.u22_snag_photos_file_from_unchecked() = ''slots'' THEN
    SELECT count(*) INTO n FROM public.document_files f JOIN public.document_slots sl ON sl.id = f.slot_id
     WHERE sl.candidate_label LIKE ''snag:'' || p_snag::text || '':%'' AND f.is_current AND f.withdrawn_at IS NULL;
  ELSE
    SELECT count(*) INTO n FROM public.snag_photos p WHERE p.snag_id = p_snag AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.evidence_status = ''accepted'';
  END IF;';
        old_shot text := 'IF NOT EXISTS (SELECT 1 FROM public.snag_photos p WHERE p.snag_id = p_snag AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.evidence_status = ''accepted''';
        new_shot text := 'IF (CASE WHEN public.u22_snag_photos_file_from_unchecked() = ''slots''
          THEN NOT EXISTS (SELECT 1 FROM public.document_files f JOIN public.document_slots sl ON sl.id = f.slot_id
                            WHERE lower(sl.candidate_label) = lower(''snag:'' || p_snag::text || '':'' || shot) AND f.is_current AND f.withdrawn_at IS NULL)
          ELSE NOT EXISTS (SELECT 1 FROM public.snag_photos p WHERE p.snag_id = p_snag AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.evidence_status = ''accepted''';
        old_shot_end text := 'lower(p.shot_type) = lower(shot)) THEN';
        new_shot_end text := 'lower(p.shot_type) = lower(shot)) END) THEN';
        n1 int; n2 int;
BEGIN
  f := orig;
  n1 := (length(f) - length(replace(f, old_count, ''))) / length(old_count);
  IF n1 <> 1 THEN RAISE EXCEPTION '4480: qc_transition_snag count anchor found % times, expected 1', n1; END IF;
  f := replace(f, old_count, new_count);
  n2 := (length(f) - length(replace(f, old_shot, ''))) / length(old_shot);
  IF n2 <> 1 THEN RAISE EXCEPTION '4480: qc_transition_snag shot anchor found % times, expected 1', n2; END IF;
  f := replace(f, old_shot, new_shot);
  n2 := (length(f) - length(replace(f, old_shot_end, ''))) / length(old_shot_end);
  IF n2 <> 1 THEN RAISE EXCEPTION '4480: qc_transition_snag shot end anchor found % times, expected 1', n2; END IF;
  f := replace(f, old_shot_end, new_shot_end);
  EXECUTE f;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Ownership and rights (no grant, role or permission change; the pattern of 0931)
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT ON snag_types, snags, snag_photos TO sham_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'u22_snag_doc_type_ensure(uuid,text)', 'u22_snag_photo_slot_sync()',
    'u22_snag_photos_file_from_unchecked()', 'u22_snag_photos_file_from()', 'u22_snag_photos_read_json()', 'admin_set_u22_snag_photos_read(text,text,integer)',
    'qc_snag_snap(uuid)', 'qc_transition_snag(uuid,integer,text,text,boolean,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY['qc_snag_snap(uuid)', 'qc_transition_snag(uuid,integer,text,text,boolean,jsonb)',
      'u22_snag_photos_file_from()', 'u22_snag_photos_read_json()', 'admin_set_u22_snag_photos_read(text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;
