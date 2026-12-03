-- 2351 (N-126 attachments, F4 file sources): the files of a register record (Document Transmittals, 2350) are listed by files_of('register_record', id).
-- Mirror: apps/api/prisma/migrations/2351_register_record_files/migration.sql (kept identical).
-- Files of a register record already live in document_files, through a document slot with register_entity_id (046). They were read by the register screen only.
-- This adds ONE security-invoker view over those two tables and ONE file_sources row that points at it. Same rows the caller can already read (row-level security of
-- document_slots and document_files applies to the caller); no table, no permission key, no role, no change to upload, download or scan. Needs 1680 (file_sources).
CREATE OR REPLACE VIEW register_record_files WITH (security_invoker = true) AS
  SELECT f.id, s.register_entity_id AS entity_id, f.storage_key, f.original_name, f.mime_type, f.size_bytes, f.sha256, f.uploaded_at, f.withdrawn_at, f.is_current
    FROM public.document_files f JOIN public.document_slots s ON s.id = f.slot_id
   WHERE s.register_entity_id IS NOT NULL;

DO $$
BEGIN
  REVOKE ALL ON register_record_files FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT SELECT ON public.register_record_files TO pmis_app; END IF;
END $$;

INSERT INTO file_sources (source, name_en, name_ar, source_table, id_column, owner_kind, owner_column, key_column, name_column, mime_column, size_column, sha_column, at_column, live_where, module_key, sort_order)
VALUES ('register_record_file', 'Register record file', 'ملف سجل', 'register_record_files', 'id', 'register_record', 'entity_id', 'storage_key', 'original_name', 'mime_type', 'size_bytes', 'sha256', 'uploaded_at',
        't.withdrawn_at IS NULL AND t.is_current', 'registers', 20)
ON CONFLICT (source) DO NOTHING;
