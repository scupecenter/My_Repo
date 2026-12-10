-- 9787_deliverables_acceptance_document (LS-1 item 8): the acceptance document slot of a Deliverable.
-- Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/9787_deliverables_acceptance_document.sql (kept identical to prisma/migrations/9787_deliverables_acceptance_document/migration.sql).
--
-- The 2026-11-29 links-and-Settings audit (item 8) found the acceptance document slot missing: Q71 gives every
-- deliverable an acceptance reference AND a document; main has the reference (acceptance_ref, text, stays required)
-- and the deliverable's own document (deliverable_file, required at submit, unchanged), but no named slot for the
-- ACCEPTANCE document in the record's Documents tab. This seeds one published Document Library type, DLV_ACCEPTANCE,
-- placed on the deliverables register (the 075/0076 seed pattern). The slot machinery (037/046/055) then offers the
-- slot to a record whose slot set is first built after this seed: a new record at its first entry. A record with an
-- older document_record_snapshots row stays pinned to that set when edited, reopened or given another entry version
-- (its snapshot predates the type's published_at; the version is apply_to 'new_only'). A record with no snapshot yet
-- can receive the slot on its first eligible sync, and a permitted editor can always add the optional type to an
-- older entry by hand (055 doc_add_record_slot). Nothing is backfilled in bulk or reopened.
-- Optional: is_mandatory false, so doc_record_missing_core never lists it and the submit gate (deliverable_file only)
-- is unchanged. acceptance_ref stays required text; the acceptance test record link (1772, #1766) is untouched.
-- No new endpoint, grant, role or ACL change; the Document Library keeps full edit control of the type.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE did uuid; spec jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM register_definitions WHERE register_key = 'deliverables') THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM document_types WHERE code = 'DLV_ACCEPTANCE') THEN RETURN; END IF;
  spec := jsonb_build_object('kind', 'scanned_document', 'form_kind', NULL, 'name_en', 'Acceptance document', 'name_ar', 'مستند القبول',
    'placements', jsonb_build_array(jsonb_build_object('target', 'register', 'ref', 'deliverables')), 'mandatory', false,
    'condition_rule', NULL, 'formats', jsonb_build_array('pdf', 'jpg', 'jpeg', 'png'), 'max_size_mb', 20, 'min_files', 1, 'max_files', NULL, 'photo_rules', NULL,
    'expiry_tracked', false, 'blank_form_file_id', NULL, 'is_active', true);
  INSERT INTO document_types (code, name_en, kind, is_active, lib_managed, published_version, needs_review, updated_at)
  VALUES ('DLV_ACCEPTANCE', 'Acceptance document', 'scanned_document', false, true, 0, false, now()) RETURNING id INTO did;
  PERFORM doc_apply_spec(did, spec);
  PERFORM doc_snapshot_version(did, 'new_only', DATE '2024-01-01', 'seed: migration 9787 (LS-1 item 8 acceptance document)', 0);
END $$;
