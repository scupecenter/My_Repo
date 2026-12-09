-- 9522: a photo field for field visits (additive, data only: no table, no column). Field visits are bookings on the
-- car-dispatcher register (0824), so the new type places on that register's booking records, the same placement the
-- assignment letter uses. Photos of kind `photo` appear in the Gallery on their own (media.gallery document_kinds).
-- Defaults: optional, at least 1 photo, images only (the admin switches mandatory on and sets the minimum per type). An existing type is never touched.
DO $$
DECLARE r record; did uuid; spec jsonb; pl jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('PHOTO_FIELD_VISIT', 'Field visit photos', 'صور الزيارة الميدانية')
  ) AS v(code, name_en, name_ar) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM document_types WHERE code = r.code);
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM register_definitions WHERE register_key = 'car_dispatcher');
    pl := jsonb_build_object('target', 'register', 'ref', 'car_dispatcher', 'record_type', 'booking');
    spec := jsonb_build_object('kind', 'photo', 'form_kind', NULL, 'name_en', r.name_en, 'name_ar', r.name_ar,
      'placements', jsonb_build_array(pl), 'mandatory', false, 'condition_rule', NULL,
      'formats', jsonb_build_array('jpg', 'jpeg', 'png', 'webp', 'heic'), 'max_size_mb', 20, 'min_files', 1, 'max_files', NULL, 'photo_rules', NULL,
      'expiry_tracked', false, 'blank_form_file_id', NULL, 'is_active', true);
    INSERT INTO document_types (code, name_en, kind, is_active, lib_managed, published_version, needs_review, updated_at)
    VALUES (r.code, r.name_en, 'photo', false, true, 0, false, now()) RETURNING id INTO did;
    PERFORM doc_apply_spec(did, spec);
    UPDATE document_types SET is_active = true WHERE id = did;   -- doc_apply_spec does not read is_active
    PERFORM doc_snapshot_version(did, 'new_only', DATE '2024-01-01', 'seed: migration 9522 (field visit photos)', 0);
  END LOOP;
END $$;

-- doc_apply_spec and doc_snapshot_version seed and version document types; only migrations and the documents
-- admin definers call them, as owner.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE EXECUTE ON FUNCTION public.doc_apply_spec(uuid, jsonb) FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE EXECUTE ON FUNCTION public.doc_apply_spec(uuid, jsonb) FROM pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE EXECUTE ON FUNCTION public.doc_snapshot_version(uuid, text, date, text, integer) FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE EXECUTE ON FUNCTION public.doc_snapshot_version(uuid, text, date, text, integer) FROM pmis_app;
  END IF;
END $$;
