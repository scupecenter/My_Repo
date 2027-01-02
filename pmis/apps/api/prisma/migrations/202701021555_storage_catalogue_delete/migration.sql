-- 202701021555_storage_catalogue_delete: central catalogue registration (tab 6) and
-- complete delete for the storage connectors (packages 27 S3/MinIO, 50
-- Azure/GCS/WebDAV, 59 FTP/SFTP; migrations 12732/12733). Late-binding number
-- so settings_registry (9639/9642) and intfw_connections (9991) exist on a
-- fresh install. OFF by default, sealed secret only, zero environment or setup step, the
-- one automation_event_outbox unchanged. Mirror:
-- apps/api/prisma/migrations/202701021555_storage_catalogue_delete/migration.sql
-- (kept identical). Additive. SAFE TO REPEAT.

DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN
    RETURN;
  END IF;
  FOR r IN
    SELECT * FROM (VALUES
      ('integrations.s3_storage', 'S3 / MinIO storage', 'تخزين S3 / MinIO', 60),
      ('integrations.azure_blob_storage', 'Azure Blob Storage', 'تخزين Azure Blob', 61),
      ('integrations.gcs_storage', 'Google Cloud Storage', 'تخزين Google Cloud', 62),
      ('integrations.webdav_storage', 'WebDAV storage', 'تخزين WebDAV', 63),
      ('integrations.ftp_storage', 'FTP / FTPS storage', 'تخزين FTP / FTPS', 64),
      ('integrations.sftp_storage', 'SFTP storage', 'تخزين SFTP', 65)
    ) AS v(key, label_en, label_ar, ord)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'settings_registry'
                 AND column_name = 'editor') THEN
      INSERT INTO public.settings_registry
        (key, group_name, kind, default_value, owner_door, screen, description,
         source, updated_at, scopes, validation, editor, consumers)
      VALUES (r.key, 'integrations', 'object',
        jsonb_build_object('enabled', false, 'tab', 6,
          'template_key', substring(r.key FROM 14),
          'conflict_policy', 'manual', 'inbound_enabled', false),
        'intfw_connection_save', '/settings/integration-framework',
        r.label_en || ' connector: off by default, sealed secret, fresh-test fingerprint gate, complete delete.',
        'storage connectors (999949): central catalogue tab 6', now(),
        ARRAY['global'], '{}'::jsonb,
        jsonb_build_object('control', 'json', 'section', 'integrations/storage',
          'label_en', r.label_en, 'label_ar', r.label_ar, 'order', r.ord),
        jsonb_build_array(jsonb_build_object('surface', 'web',
          'route', '/admin/settings/integration-framework',
          'en', r.label_en, 'ar', r.label_ar)))
      ON CONFLICT (key) DO UPDATE SET
        group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
        default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door,
        screen = EXCLUDED.screen, description = EXCLUDED.description,
        source = EXCLUDED.source, updated_at = now(),
        scopes = EXCLUDED.scopes, validation = EXCLUDED.validation,
        editor = EXCLUDED.editor, consumers = EXCLUDED.consumers;
    ELSE
      INSERT INTO public.settings_registry
        (key, group_name, kind, default_value, owner_door, screen, description,
         source, updated_at)
      VALUES (r.key, 'integrations', 'object',
        jsonb_build_object('enabled', false, 'tab', 6,
          'template_key', substring(r.key FROM 14)),
        'intfw_connection_save', '/settings/integration-framework',
        r.label_en || ' connector: off by default, sealed secret, complete delete.',
        'storage connectors (999949): central catalogue tab 6', now())
      ON CONFLICT (key) DO NOTHING;
    END IF;
  END LOOP;
END $$;

-- Complete delete of one storage connection, one audited door: inbound mirror
-- objects, framework webhook subscriptions, inbound sources and the
-- connection row itself (config, sealed secret, OAuth tokens). Refuses any
-- connection whose template is not a storage template. The settings_registry
-- catalogue declaration stays as the OFF-by-default registration.
CREATE OR REPLACE FUNCTION public.storage_connection_delete(p_key text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cur public.intfw_connections%ROWTYPE;
  v_counts jsonb := '{}'::jsonb;
  v_n integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.intfw_connections WHERE key = p_key FOR UPDATE;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(cur.config ->> 'template_key', '') NOT IN (
      's3_storage', 'azure_blob_storage', 'gcs_storage',
      'webdav_storage', 'ftp_storage', 'sftp_storage') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'This connection is not a storage connection.'));
  END IF;
  IF to_regclass('public.storage_connector_objects') IS NOT NULL THEN
    DELETE FROM public.storage_connector_objects WHERE connection_id = cur.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('storage_connector_objects', v_n);
  END IF;
  IF to_regclass('public.intfw_webhook_subscriptions') IS NOT NULL THEN
    DELETE FROM public.intfw_webhook_subscriptions WHERE connection_key = cur.key;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('intfw_webhook_subscriptions', v_n);
  END IF;
  IF to_regclass('public.inbound_sources') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'inbound_sources'
                   AND column_name = 'connection_key') THEN
    EXECUTE 'DELETE FROM public.inbound_sources WHERE connection_key = $1' USING cur.key;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('inbound_sources', v_n);
  END IF;
  DELETE FROM public.intfw_connections WHERE id = cur.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('intfw_connections', v_n);
  PERFORM public.ext_audit('storage_connection_deleted', 'intfw_connection', cur.key,
    public.intfw_connection_json(cur),
    jsonb_build_object('key', cur.key, 'deleted', true, 'counts', v_counts),
    btrim(p_reason));
  RETURN jsonb_build_object('key', cur.key, 'deleted', true, 'counts', v_counts);
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.storage_connection_delete(text, text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.storage_connection_delete(text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.storage_connection_delete(text, text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.storage_connection_delete(text, text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('storage_catalogue_delete_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999949, 'packages', jsonb_build_array(27, 50, 59),
          'note', 'Storage connectors registered in the central catalogue (tab 6, OFF) with a complete-delete door.'),
        'Packages 27/50/59: central catalogue + complete delete (migration 999949).');
