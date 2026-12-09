-- 1668: DAY1-39, a photo field for the site-visit record (the exploratory visit of the Site Requests register, 0825). Additive, data only:
-- no table, no column, no grant, no endpoint. Same mechanism as 0470 (decision 32): a document type of kind `photo` with a placement on the
-- register, a mandatory flag and min_files / max_files, all edited in Settings > Documents > Document types. Photos of kind `photo` appear in
-- the Gallery on their own (media.gallery document_kinds). The kind of a Site Requests record lives in data->>'request_kind', not in
-- record_type, so the type is scoped to exploratory visits with a condition rule on the record (the shared rule language, ADR 0009 section 7).
-- Defaults: optional, at least 1 photo, images only (the admin switches mandatory on and sets the minimum per type). An existing type is never touched.
-- Mirror: db/sql/1668_site_visit_photos.sql (kept identical).
DO $$
DECLARE did uuid; spec jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM document_types WHERE code = 'PHOTO_SITE_VISIT')
     AND EXISTS (SELECT 1 FROM register_definitions WHERE register_key = 'permits_hse') THEN
    spec := jsonb_build_object('kind', 'photo', 'form_kind', NULL,
      'name_en', 'Site visit: photos of the exploratory visit', 'name_ar', 'زيارة الموقع: صور الزيارة الاستكشافية',
      'placements', jsonb_build_array(jsonb_build_object('target', 'register', 'ref', 'permits_hse')),
      'mandatory', false,
      'condition_rule', jsonb_build_object('eq', jsonb_build_array('record.data.request_kind', 'exploratory_visit')),
      'formats', jsonb_build_array('jpg', 'jpeg', 'png', 'webp', 'heic'), 'max_size_mb', 20, 'min_files', 1, 'max_files', NULL, 'photo_rules', NULL,
      'expiry_tracked', false, 'blank_form_file_id', NULL, 'is_active', true);
    INSERT INTO document_types (code, name_en, kind, is_active, lib_managed, published_version, needs_review, updated_at)
    VALUES ('PHOTO_SITE_VISIT', 'Site visit: photos of the exploratory visit', 'photo', false, true, 0, false, now()) RETURNING id INTO did;
    PERFORM doc_apply_spec(did, spec);
    UPDATE document_types SET is_active = true WHERE id = did;   -- doc_apply_spec does not read is_active
    PERFORM doc_snapshot_version(did, 'new_only', DATE '2024-01-01', 'seed: migration 1668 (DAY1-39 site-visit photos)', 0);
  END IF;
END $$;
