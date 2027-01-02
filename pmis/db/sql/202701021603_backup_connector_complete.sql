-- 202701021603_backup_connector_complete: package 28 (Backup/Restore/Drive) connector
-- completion on #3898. Central catalogue registration (tab 6, OFF, Arabic and
-- English), inbound object mirror with field mapping + conflict policy, fresh
-- test proof bound to the configuration fingerprint, complete delete, and
-- emission onto the ONE automation_event_outbox (guarded; no parallel queue).
-- Sealed secret only; zero env/installer for activation. Late-binding number
-- so settings_registry (9639/9642) exists on a fresh install. Mirror:
-- apps/api/prisma/migrations/202701021603_backup_connector_complete/migration.sql
-- (kept identical). Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.backup_connector_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  destination text NOT NULL CHECK (destination IN ('local', 's3', 'drive')),
  external_id text NOT NULL CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 1024),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 1024),
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  checksum text CHECK (checksum IS NULL OR checksum ~ '^[0-9a-f]{64}$'),
  provider_fields jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(provider_fields) = 'object'),
  sync_state text NOT NULL DEFAULT 'synced'
    CHECK (sync_state IN ('synced', 'conflict', 'skipped', 'deleted')),
  conflict_detail text CHECK (conflict_detail IS NULL OR char_length(conflict_detail) <= 500),
  provider_updated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (destination, external_id)
);
CREATE INDEX IF NOT EXISTS backup_connector_objects_dest_idx
  ON public.backup_connector_objects (destination, name);
REVOKE ALL ON public.backup_connector_objects FROM PUBLIC;
ALTER TABLE public.backup_connector_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_connector_objects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON public.backup_connector_objects;
CREATE POLICY rls_definer ON public.backup_connector_objects
  TO sham_definer, pmis_reset_owner USING (true) WITH CHECK (true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.backup_connector_objects FROM sham_app, sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.backup_connector_objects FROM sham_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.backup_connector_objects TO sham_definer;
  GRANT SELECT, UPDATE ON public.backup_connector_objects TO pmis_reset_owner;
END $$;

-- Central catalogue: tab 6, OFF by default, ar/en labels, no secret declared.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry'
               AND column_name = 'editor') THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description,
       source, updated_at, scopes, validation, editor, consumers)
    VALUES ('integrations.backup_restore', 'integrations', 'object',
      '{"enabled":false,"tab":6,"destination":"local","schedule_hour":2,"retention_copies":14,"backup_conflict_policy":"manual"}'::jsonb,
      'admin_save_backup_activation', '/settings/backup',
      'Backup/Restore/Drive connector: off by default, sealed secret, fresh-test fingerprint gate, complete delete.',
      'backup connector (999950): central catalogue tab 6', now(),
      ARRAY['global'], '{}'::jsonb,
      '{"control":"json","section":"integrations/storage","label_en":"Backup, restore and Drive","label_ar":"النسخ الاحتياطي والاستعادة وDrive","order":66}'::jsonb,
      '[{"surface":"web","route":"/admin/settings/backup","en":"Backup, restore and Drive","ar":"النسخ الاحتياطي والاستعادة وDrive"}]'::jsonb)
    ON CONFLICT (key) DO UPDATE SET
      group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
      default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door,
      screen = EXCLUDED.screen, description = EXCLUDED.description,
      source = EXCLUDED.source, updated_at = now(), scopes = EXCLUDED.scopes,
      validation = EXCLUDED.validation, editor = EXCLUDED.editor,
      consumers = EXCLUDED.consumers;
  ELSE
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description,
       source, updated_at)
    VALUES ('integrations.backup_restore', 'integrations', 'object',
      '{"enabled":false,"tab":6,"destination":"local"}'::jsonb,
      'admin_save_backup_activation', '/settings/backup',
      'Backup/Restore/Drive connector: off by default, sealed secret, complete delete.',
      'backup connector (999950): central catalogue tab 6', now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- The activation shape now also carries field mapping, conflict policy and the
-- fresh-test proof (fingerprint + expiry; never the secret).
CREATE OR REPLACE FUNCTION public.backup_activation_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'backup.activation';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'destination', coalesce(nullif(v ->> 'destination', ''), 'local'),
    'schedule_hour', coalesce((v ->> 'schedule_hour')::int, 2),
    'retention_copies', coalesce((v ->> 'retention_copies')::int, 14),
    'endpoint', coalesce(v ->> 'endpoint', ''), 'bucket', coalesce(v ->> 'bucket', ''),
    'region', coalesce(nullif(v ->> 'region', ''), 'us-east-1'),
    'access_key', coalesce(v ->> 'access_key', ''),
    'has_secret', coalesce(v ->> 'secret_enc', '') <> '',
    'backup_field_mapping', coalesce(v -> 'field_mapping', '{}'::jsonb),
    'backup_conflict_policy', coalesce(nullif(v ->> 'conflict_policy', ''), 'manual'),
    'test_proof', v -> 'test_proof',
    'last_run', v -> 'last_run', 'last_restore', v -> 'last_restore',
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.backup_connector_config_save(p_json jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('backup.activation', '{"enabled": false}'::jsonb,
    'Activation: backup destination, schedule and retention from Settings (secret sealed).', now())
  ON CONFLICT (key) DO NOTHING;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb)
      || jsonb_build_object(
        'field_mapping', coalesce(p_json -> 'field_mapping', '{}'::jsonb),
        'conflict_policy', coalesce(nullif(p_json ->> 'conflict_policy', ''), 'manual')),
    updated_at = clock_timestamp()
   WHERE key = 'backup.activation';
  RETURN public.backup_activation_json();
END $$;

CREATE OR REPLACE FUNCTION public.backup_connector_proof_save(p_fingerprint text, p_expires_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF coalesce(p_fingerprint, '') !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('backup.activation', '{"enabled": false}'::jsonb,
    'Activation: backup destination, schedule and retention from Settings (secret sealed).', now())
  ON CONFLICT (key) DO NOTHING;
  UPDATE public.settings SET value = jsonb_set(coalesce(value, '{}'::jsonb),
      ARRAY['test_proof'],
      jsonb_build_object('fingerprint', p_fingerprint, 'expires_at', p_expires_at,
        'tested_at', clock_timestamp())),
    updated_at = clock_timestamp()
   WHERE key = 'backup.activation';
  RETURN jsonb_build_object('fingerprint', p_fingerprint, 'expires_at', p_expires_at);
END $$;

-- Apply one inbound destination object to the local mirror under the conflict
-- policy. A changed size/checksum for a known external id is the conflict:
-- manual holds it, external_wins applies, local_wins skips.
CREATE OR REPLACE FUNCTION public.backup_connector_object_apply(p_json jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur public.backup_connector_objects%ROWTYPE;
  v_policy text := coalesce(nullif(p_json ->> 'conflict_policy', ''), 'manual');
  v_outcome text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO cur FROM public.backup_connector_objects
   WHERE destination = p_json ->> 'destination'
     AND external_id = p_json ->> 'external_id' FOR UPDATE;
  IF cur.id IS NULL THEN
    INSERT INTO public.backup_connector_objects
      (destination, external_id, name, size_bytes, checksum, provider_fields,
       sync_state, provider_updated_at)
    VALUES (p_json ->> 'destination', p_json ->> 'external_id', p_json ->> 'name',
      nullif(p_json ->> 'size_bytes', '')::bigint,
      nullif(p_json ->> 'checksum', ''),
      coalesce(p_json -> 'provider_fields', '{}'::jsonb), 'synced',
      nullif(p_json ->> 'provider_updated_at', '')::timestamptz)
    RETURNING * INTO cur;
    v_outcome := 'created';
  ELSIF cur.size_bytes IS DISTINCT FROM nullif(p_json ->> 'size_bytes', '')::bigint
     OR cur.checksum IS DISTINCT FROM nullif(p_json ->> 'checksum', '') THEN
    IF v_policy = 'external_wins' THEN
      UPDATE public.backup_connector_objects SET
        name = p_json ->> 'name',
        size_bytes = nullif(p_json ->> 'size_bytes', '')::bigint,
        checksum = nullif(p_json ->> 'checksum', ''),
        provider_fields = coalesce(p_json -> 'provider_fields', '{}'::jsonb),
        sync_state = 'synced', conflict_detail = NULL,
        provider_updated_at = nullif(p_json ->> 'provider_updated_at', '')::timestamptz,
        updated_at = now()
       WHERE id = cur.id RETURNING * INTO cur;
      v_outcome := 'applied';
    ELSIF v_policy = 'local_wins' THEN
      UPDATE public.backup_connector_objects SET sync_state = 'skipped', updated_at = now()
       WHERE id = cur.id RETURNING * INTO cur;
      v_outcome := 'skipped';
    ELSE
      UPDATE public.backup_connector_objects SET sync_state = 'conflict',
        conflict_detail = left('destination object changed size/checksum for '
          || cur.external_id, 500), updated_at = now()
       WHERE id = cur.id RETURNING * INTO cur;
      v_outcome := 'conflict';
    END IF;
  ELSE
    UPDATE public.backup_connector_objects SET sync_state = 'synced',
      provider_fields = coalesce(p_json -> 'provider_fields', provider_fields),
      updated_at = now()
     WHERE id = cur.id RETURNING * INTO cur;
    v_outcome := 'unchanged';
  END IF;
  RETURN jsonb_build_object('outcome', v_outcome, 'id', cur.id,
    'destination', cur.destination, 'external_id', cur.external_id,
    'sync_state', cur.sync_state);
END $$;

-- Paged mirror read: limit/offset walk the whole mirror, total proves the rest.
CREATE OR REPLACE FUNCTION public.backup_connector_objects_json(
  p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(coalesce(p_limit, 100), 1), 1000);
  v_offset integer := GREATEST(coalesce(p_offset, 0), 0);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(row_to_json(o)::jsonb ORDER BY o.destination, o.name)
      FROM (SELECT id, destination, external_id, name, size_bytes, checksum,
                   provider_fields, sync_state, conflict_detail,
                   provider_updated_at, created_at, updated_at
              FROM public.backup_connector_objects
             ORDER BY destination, name LIMIT v_limit OFFSET v_offset) o),
      '[]'::jsonb),
    'total', (SELECT count(*) FROM public.backup_connector_objects),
    'limit', v_limit, 'offset', v_offset);
END $$;

-- Report Center source rows: activation state + mirror counts, no secret.
CREATE OR REPLACE FUNCTION public.backup_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb := public.backup_activation_json();
BEGIN
  RETURN jsonb_build_object(
    'enabled', v -> 'enabled', 'destination', v -> 'destination',
    'schedule_hour', v -> 'schedule_hour', 'retention_copies', v -> 'retention_copies',
    'has_secret', v -> 'has_secret', 'last_run', v -> 'last_run',
    'last_restore', v -> 'last_restore',
    'objects_total', (SELECT count(*) FROM public.backup_connector_objects),
    'objects_conflict', (SELECT count(*) FROM public.backup_connector_objects
                          WHERE sync_state = 'conflict'));
END $$;

-- Complete delete: mirror objects and the activation row itself (config,
-- sealed secret, proof, last run/restore). External backup archives are the
-- owner's data and are never deleted by disconnecting the connector.
CREATE OR REPLACE FUNCTION public.backup_connection_delete(p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_objects integer; v_settings integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.backup_connector_objects;
  GET DIAGNOSTICS v_objects = ROW_COUNT;
  DELETE FROM public.settings WHERE key = 'backup.activation';
  GET DIAGNOSTICS v_settings = ROW_COUNT;
  PERFORM public.log_audit_write('backup_connection_deleted', 'setting',
    'backup.activation', NULL,
    jsonb_build_object('deleted', true, 'objects', v_objects,
      'settings_rows', v_settings), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'enabled', false, 'has_secret', false,
    'objects_deleted', v_objects, 'settings_rows_deleted', v_settings);
END $$;

-- One outbox only: mirror changes emit onto automation_event_outbox when the
-- automation bus exists (guarded columns; dedupe per object + state + update).
CREATE OR REPLACE FUNCTION public.backup_connector_outbox_emit()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name = 'automation_event_outbox'
                   AND column_name = 'dedupe_key')
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name = 'automation_event_outbox'
                   AND column_name = 'subject_key') THEN
    INSERT INTO public.automation_event_outbox
      (source, event, subject, subject_key, dedupe_key, status, attempts, available_at)
    VALUES ('backup', 'backup.object.' || NEW.sync_state,
      jsonb_build_object('object_id', NEW.id, 'destination', NEW.destination,
        'external_id', NEW.external_id, 'name', NEW.name,
        'sync_state', NEW.sync_state),
      'backup:' || NEW.id::text,
      'backup:' || NEW.id::text || ':' || NEW.sync_state || ':'
        || extract(epoch FROM NEW.updated_at)::bigint::text,
      'pending', 0, now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS backup_connector_objects_outbox_emit
  ON public.backup_connector_objects;
CREATE TRIGGER backup_connector_objects_outbox_emit
  AFTER INSERT OR UPDATE OF sync_state ON public.backup_connector_objects
  FOR EACH ROW EXECUTE FUNCTION public.backup_connector_outbox_emit();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'backup_activation_json()',
      'backup_connector_config_save(jsonb,text)',
      'backup_connector_proof_save(text,timestamptz)',
      'backup_connector_object_apply(jsonb)',
      'backup_connector_objects_json(integer,integer)',
      'backup_report_json()', 'backup_connection_delete(text)',
      'backup_connector_outbox_emit()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('backup_connector_complete_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999950, 'package', 28,
          'note', 'Backup/Restore/Drive central catalogue, mirror mapping/conflict, proof, complete delete, one outbox.'),
        'Package 28: backup connector completion (migration 999950).');

-- Data reset coverage (0152): backup_connector_objects is the mirror inventory
-- of the external backup destination (object identity, size, checksum and sync
-- or conflict state), an organisation record like the m365 sync state, so KEEP:
-- a project reset never deletes the backup inventory, and disconnecting the
-- connector deletes it only through backup_connection_delete(). The reset role
-- already holds SELECT, UPDATE above. data_reset_plan() is patched in place
-- (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''backup_connector_objects''' IN def) = 0 THEN
    IF position('''data_reset_marker''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: data_reset_marker anchor was not found'; END IF;
    def := replace(def, '''data_reset_marker''', '''data_reset_marker'', ''backup_connector_objects''');
    EXECUTE def;
  END IF;
END $$;
