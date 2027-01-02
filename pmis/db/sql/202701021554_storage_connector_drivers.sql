-- 202701021554_storage_connector_drivers: packages 50 + 59 (Azure Blob, Google
-- Cloud Storage, WebDAV, FTP, SFTP) under the central connector framework,
-- beside package 27 (S3/MinIO, 12732). The connections themselves live in
-- intfw_connections (one template per driver, sealed vault secret, smoke
-- gate with configuration fingerprint) and the inbound mirror, delivery
-- log and dead-letter already ride storage_connector_objects, intfw_events
-- and automation_event_outbox from 12732 — no parallel table, engine or
-- queue. This migration only widens the stored-object driver vocabulary
-- and the document-store resolution door to every storage template.
-- Additive. SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/202701021554_storage_connector_drivers/migration.sql (kept identical).

-- stored_object_meta.driver: local | s3 -> every storage driver.
DO $$
DECLARE v_name text;
BEGIN
  SELECT conname INTO v_name
    FROM pg_constraint
   WHERE conrelid = 'public.stored_object_meta'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%driver%';
  IF v_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.stored_object_meta DROP CONSTRAINT %I', v_name);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.stored_object_meta'::regclass
                    AND conname = 'stored_object_meta_driver_check') THEN
    ALTER TABLE public.stored_object_meta
      ADD CONSTRAINT stored_object_meta_driver_check
      CHECK (driver IN ('local', 's3', 'azure', 'gcs', 'webdav', 'ftp', 'sftp'));
  END IF;
END $$;

-- Document-store resolution door: the enabled storage connection (any
-- driver) whose smoke gate passed, for the document store and data-reset.
-- The API still re-checks the configuration fingerprint and freshness
-- before every use; the sealed secret leaves the database only as its
-- vault envelope. RBAC and forced RLS are unchanged from 12732: the mirror
-- table keeps its guard trigger, closed grants and FORCE ROW LEVEL
-- SECURITY, and connection deletion cascades the mirror rows.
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
      AND c.config ->> 'template_key' IN (
        's3_storage', 'azure_blob_storage', 'gcs_storage',
        'webdav_storage', 'ftp_storage', 'sftp_storage')
      AND CASE WHEN c.config ->> 'document_store' IN ('true', 'false')
               THEN (c.config ->> 'document_store')::boolean ELSE true END
    ORDER BY c.updated_at DESC LIMIT 1),
    jsonb_build_object('found', false));
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.storage_connector_document_store_json() OWNER TO sham_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.storage_connector_document_store_json() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.storage_connector_document_store_json() TO sham_definer';
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('storage_connector_drivers_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12733, 'packages', jsonb_build_array(50, 59),
          'note', 'Azure Blob, Google Cloud Storage, WebDAV, FTP and SFTP storage connectors under the central framework; driver vocabulary + document-store door widened.'),
        'Packages 50 + 59: Azure/GCS/WebDAV/FTP/SFTP connectors (migration 12733).');
