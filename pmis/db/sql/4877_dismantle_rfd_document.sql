-- 4877_dismantle_rfd_document: the RFD document type of the Document Library, placed on both Dismantle parts.
-- Mirror: apps/api/prisma/migrations/4877_dismantle_rfd_document/migration.sql (kept identical).
--
-- Owner decision 2026-10-31 (Q41, docs/plans/2026-10-31-dismantle-stream-views-documents.md): the RFD starts every Dismantle
-- part. The register record keeps the RFD date and reference (0020); the RFD DOCUMENT is a Library type placed on the
-- register 'dismantle' (record types cw and te), so every Dismantle record gets its RFD slot and the register drawer's
-- Documents section (RecordDocuments, Q131) serves the upload with the generic versions / withdraw / download / audit flow.
-- Not mandatory: the register rule asks for the RFD date, not the file; an admin can tighten the type in Settings > Document
-- Library. Formats are PDF and images (owner answer Q100); the size limit is the library default (20 MB).
-- Additive and idempotent; nothing is published over existing types, and existing records build the slot on their next sync
-- (doc_sync_record_slots_core inserts the missing slot, the same path as a new placement).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.document_types (code, name_en, name_ar, kind, is_active, lib_managed, published_version, updated_at)
SELECT 'RFD', 'RFD request', 'طلب الفك (RFD)', 'scanned_document', true, true, 1, now()
WHERE NOT EXISTS (SELECT 1 FROM public.document_types WHERE code = 'RFD');

INSERT INTO public.document_type_versions (doc_type_id, version_no, spec, is_mandatory, is_active, apply_to, reason)
SELECT dt.id, 1, jsonb_build_object(
    'kind', 'scanned_document', 'form_kind', NULL, 'name_en', 'RFD request', 'name_ar', 'طلب الفك (RFD)',
    'placements', jsonb_build_array(
      jsonb_build_object('target', 'register', 'ref', 'dismantle', 'record_type', 'cw'),
      jsonb_build_object('target', 'register', 'ref', 'dismantle', 'record_type', 'te')),
    'mandatory', false, 'condition_rule', NULL, 'formats', jsonb_build_array('pdf', 'jpg', 'jpeg', 'png'),
    'max_size_mb', 20, 'min_files', 1, 'max_files', NULL, 'photo_rules', NULL, 'expiry_tracked', false,
    'blank_form_file_id', NULL, 'is_active', true),
  false, true, 'new_only', 'Seed: the RFD document of a Dismantle record (4877).'
FROM public.document_types dt
WHERE dt.code = 'RFD'
  AND NOT EXISTS (SELECT 1 FROM public.document_type_versions v WHERE v.doc_type_id = dt.id AND v.version_no = 1);

INSERT INTO public.document_type_placements (doc_type_id, kind, register_key, record_type)
SELECT dt.id, 'register', 'dismantle', x.rt
FROM public.document_types dt CROSS JOIN (VALUES ('cw'), ('te')) AS x(rt)
WHERE dt.code = 'RFD'
  AND NOT EXISTS (SELECT 1 FROM public.document_type_placements p
                  WHERE p.doc_type_id = dt.id AND p.kind = 'register' AND p.register_key = 'dismantle' AND p.record_type = x.rt);
