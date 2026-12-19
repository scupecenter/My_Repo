-- 1702 (FR-5 step 4, one download path): a company document by its own id, so GET /files/{id}/download can serve it like every other stored file.
-- Additive: one read function, no table, no column, no change to company_document_file(uuid,uuid) or its route (both stay as the alias for one release).
-- Same facts and the same audit row as company_document_file; the difference is only that the party is read from the row instead of given.
-- Returns NULL (not an error) when the id is not a company document with a stored file, so the caller can go on to the next kind of file.
-- The API checks the contractors or procurement module right before calling it, exactly as for the existing download.
CREATE OR REPLACE FUNCTION company_document_file_by_id(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.company_documents%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.company_documents x WHERE x.id = p_id AND x.storage_key IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM public.log_audit_write('company_document_download', 'company_document', d.id::text, NULL,
    jsonb_build_object('party_id', d.party_id, 'original_name', d.original_name, 'size_bytes', d.size_bytes, 'sha256', d.sha256), NULL);
  RETURN jsonb_build_object('storage_key', d.storage_key, 'original_name', d.original_name, 'mime_type', d.mime_type, 'size_bytes', d.size_bytes);
END $$;

DO $$
BEGIN
  ALTER FUNCTION company_document_file_by_id(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION company_document_file_by_id(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION company_document_file_by_id(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION company_document_file_by_id(uuid) TO pmis_app;
  END IF;
END $$;
