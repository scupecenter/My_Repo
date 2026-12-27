-- 12733_storage_connectors_50_59: packages 50 (Azure Blob / GCS / WebDAV)
-- and 59 (FTP/FTPS) under the central connector framework. The connections
-- live in intfw_connections and the inbound mirror in
-- storage_connector_objects (12732); this migration only generalises the
-- document-store resolution door to every storage template. No parallel
-- table, engine or queue. Additive. SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/12733_storage_connectors_50_59/migration.sql (kept identical).

CREATE OR REPLACE FUNCTION public.storage_connector_document_store_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
    RAISE EXCEPTION 'permission denied: storage connection is read only by an actor or a signed job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_build_object(
      'found', true, 'key', c.key, 'provider', c.provider, 'enabled', c.enabled,
      'config', c.config, 'secret_enc', c.secret_enc,
      'smoke_status', coalesce(c.smoke_status, 'never'), 'smoke_at', c.smoke_at,
      'smoke_config_hash', c.smoke_config_hash,
      'last_test_status', c.last_test_status, 'last_test_at', c.last_test_at)
    FROM public.intfw_connections c
    WHERE c.enabled AND coalesce(c.smoke_status, 'never') = 'passed'
      AND c.config ->> 'template_key' IN
        ('s3_storage', 'azure_blob', 'gcs_storage', 'webdav_storage', 'ftp_storage')
      AND coalesce((c.config ->> 'document_store')::boolean, true)
    ORDER BY c.updated_at DESC LIMIT 1),
    jsonb_build_object('found', false));
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.storage_connector_document_store_json() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.storage_connector_document_store_json() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.storage_connector_document_store_json() TO pmis_definer';
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('storage_connectors_50_59_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12733, 'packages', jsonb_build_array(50, 59),
          'note', 'Azure Blob/GCS/WebDAV and FTP/FTPS storage connectors under the central framework.'),
        'Packages 50/59: storage connectors (migration 12733).');
