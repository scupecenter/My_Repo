-- 999602_settings_transfer: SET-02 full settings export/preview/import through database doors.
-- Mirror: apps/api/prisma/migrations/999602_settings_transfer/migration.sql (byte-identical).
-- Every registry key is exportable/importable (stored or not), scoped rows included, sensitive and
-- nested secret-named fields redacted and listed for re-entry, each imported key schema-checked and
-- audited, bundles HMAC-signed with a key created inside Settings (sealed: sensitive registry row,
-- value never returned), transfer log kept. No direct table writes by the application role.
SELECT set_config('app.region_ids', '*', true);
SELECT set_config('app.settings_migration', 'on', true);
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.settings_transfer_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direction text NOT NULL CHECK (direction IN ('export','preview','import')),
  keys_total integer NOT NULL DEFAULT 0,
  keys_changed integer NOT NULL DEFAULT 0,
  redacted_keys text[] NOT NULL DEFAULT '{}',
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.settings_transfer_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings_transfer_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_transfer_log_read ON public.settings_transfer_log;
CREATE POLICY settings_transfer_log_read ON public.settings_transfer_log
  FOR SELECT  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_actor_is_admin('admin.settings', 'view'));
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'REVOKE ALL ON public.settings_transfer_log FROM sham_app, pmis_app';
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, consumers, sensitive, schema)
VALUES ('settings.transfer_signing_key', 'settings', 'text', '""'::jsonb, 'admin_create_settings_transfer_key',
  '/admin/settings/data/registry', 'Sealed signing key for settings transfer bundles (999602); never displayed.',
  'settings core 999602', now(), ARRAY['global'], '{}'::jsonb,
  '{"control":"text","section":"data/registry","label_en":"Settings transfer signing key","label_ar":"مفتاح توقيع نقل الإعدادات","order":0}'::jsonb,
  '[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings transfer","ar":"نقل الإعدادات"}]'::jsonb,
  true, '{"type":"string","maxLength":128}'::jsonb)
ON CONFLICT (key) DO UPDATE SET sensitive = true, owner_door = EXCLUDED.owner_door, schema = EXCLUDED.schema;

CREATE OR REPLACE FUNCTION settings_transfer_redact(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE out jsonb; k text; v jsonb; item jsonb; arr jsonb;
BEGIN
  IF jsonb_typeof(p_value) = 'object' THEN
    out := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each(p_value) LOOP
      out := out || jsonb_build_object(k,
        CASE WHEN k ~* '(password|secret|token|api_key|private_key|signing_key)' THEN NULL
             ELSE public.settings_transfer_redact(v) END);
    END LOOP;
    RETURN out;
  ELSIF jsonb_typeof(p_value) = 'array' THEN
    arr := '[]'::jsonb;
    FOR item IN SELECT e FROM jsonb_array_elements(p_value) e LOOP
      arr := arr || jsonb_build_array(public.settings_transfer_redact(item));
    END LOOP;
    RETURN arr;
  END IF;
  RETURN p_value;
END $$;

CREATE OR REPLACE FUNCTION settings_transfer_sign(p_payload jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text;
BEGIN
  SELECT value #>> '{}' INTO k FROM public.settings WHERE key = 'settings.transfer_signing_key';
  IF k IS NULL OR length(k) < 32 THEN RETURN NULL; END IF;
  RETURN encode(hmac(p_payload::text, k, 'sha256'), 'hex');
END $$;

CREATE OR REPLACE FUNCTION admin_create_settings_transfer_key(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at, version)
  VALUES ('settings.transfer_signing_key', to_jsonb(encode(gen_random_bytes(32), 'hex')),
    'Sealed signing key for settings transfer bundles (999602).', public.app_actor(), clock_timestamp(), 1)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at, version = public.settings.version + 1;
  PERFORM public.log_audit_write('settings_transfer_key_created', 'setting',
    'settings.transfer_signing_key', NULL, '"[masked]"'::jsonb, btrim(p_reason));
  RETURN jsonb_build_object('created', true, 'key', 'settings.transfer_signing_key');
END $$;

CREATE OR REPLACE FUNCTION settings_transfer_export_json() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE payload jsonb; redacted text[];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT coalesce(array_agg(key ORDER BY key), ARRAY[]::text[]) INTO redacted
  FROM public.settings_registry WHERE sensitive;
  payload := jsonb_build_object(
    'format', 'settings-transfer/1', 'exported_at', clock_timestamp(),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'key', r.key, 'scope', 'global',
        'value', CASE WHEN r.sensitive THEN NULL
                      ELSE public.settings_transfer_redact(coalesce(s.value, r.default_value)) END,
        'redacted', r.sensitive) ORDER BY r.key)
      FROM public.settings_registry r LEFT JOIN public.settings s ON s.key = r.key
      WHERE r.key <> 'settings.transfer_signing_key'), '[]'::jsonb),
    'scoped', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'key', sc.key, 'scope', sc.scope, 'project', sc.scope_project,
        'user', sc.scope_user, 'device', sc.scope_device,
        'value', CASE WHEN r.sensitive THEN NULL ELSE public.settings_transfer_redact(sc.value) END,
        'redacted', coalesce(r.sensitive, false)) ORDER BY sc.key, sc.scope)
      FROM public.settings_scoped sc
      LEFT JOIN public.settings_registry r ON r.key = sc.key), '[]'::jsonb),
    'redacted_keys', redacted);
  INSERT INTO public.settings_transfer_log (direction, keys_total, redacted_keys, actor_id)
  VALUES ('export', jsonb_array_length(payload -> 'items'), redacted, public.app_actor());
  RETURN payload || jsonb_build_object('signature', public.settings_transfer_sign(payload));
END $$;

CREATE OR REPLACE FUNCTION settings_transfer_preview_json(p_bundle jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE item jsonb; diffs jsonb := '[]'::jsonb; cur jsonb; reg public.settings_registry%ROWTYPE;
        sig_ok boolean; payload jsonb := p_bundle - 'signature';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_bundle IS NULL OR p_bundle ->> 'format' <> 'settings-transfer/1' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/format', 'invalid', 'a settings-transfer/1 bundle is required.')));
  END IF;
  sig_ok := public.settings_transfer_sign(payload) IS NOT NULL
        AND (p_bundle ->> 'signature') = public.settings_transfer_sign(payload);
  FOR item IN SELECT e FROM jsonb_array_elements(coalesce(p_bundle -> 'items', '[]'::jsonb)) e LOOP
    SELECT * INTO reg FROM public.settings_registry WHERE key = item ->> 'key';
    IF NOT FOUND THEN
      diffs := diffs || jsonb_build_array(jsonb_build_object('key', item ->> 'key', 'state', 'unregistered'));
      CONTINUE;
    END IF;
    IF coalesce((item ->> 'redacted')::boolean, false) OR reg.sensitive THEN
      diffs := diffs || jsonb_build_array(jsonb_build_object('key', reg.key, 'state', 'redacted_reentry'));
      CONTINUE;
    END IF;
    SELECT value INTO cur FROM public.settings WHERE key = reg.key;
    cur := coalesce(cur, reg.default_value);
    IF cur IS DISTINCT FROM (item -> 'value') THEN
      diffs := diffs || jsonb_build_array(jsonb_build_object('key', reg.key, 'state', 'changed',
        'current', cur, 'incoming', item -> 'value',
        'schema_error', public.settings_schema_check(reg.key, item -> 'value')));
    END IF;
  END LOOP;
  FOR item IN SELECT e FROM jsonb_array_elements(coalesce(p_bundle -> 'scoped', '[]'::jsonb)) e LOOP
    SELECT value INTO cur FROM public.settings_scoped
     WHERE key = item ->> 'key' AND scope = item ->> 'scope'
       AND scope_project IS NOT DISTINCT FROM nullif(item ->> 'project', '')
       AND scope_user IS NOT DISTINCT FROM nullif(item ->> 'user', '')::uuid
       AND scope_device IS NOT DISTINCT FROM nullif(item ->> 'device', '');
    IF cur IS DISTINCT FROM (item -> 'value')
       AND NOT coalesce((item ->> 'redacted')::boolean, false) THEN
      diffs := diffs || jsonb_build_array(jsonb_build_object('key', item ->> 'key',
        'scope', item ->> 'scope', 'state', 'changed', 'current', cur, 'incoming', item -> 'value'));
    END IF;
  END LOOP;
  INSERT INTO public.settings_transfer_log (direction, keys_total, keys_changed, actor_id)
  VALUES ('preview', jsonb_array_length(coalesce(p_bundle -> 'items', '[]'::jsonb)),
          jsonb_array_length(diffs), public.app_actor());
  RETURN jsonb_build_object('signature_valid', sig_ok, 'differences', diffs,
    'changed', jsonb_array_length(diffs),
    'redacted_keys', coalesce(p_bundle -> 'redacted_keys', '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_import_settings(p_bundle jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE item jsonb; reg public.settings_registry%ROWTYPE; err jsonb; before jsonb;
        changed int := 0; skipped text[] := ARRAY[]::text[]; payload jsonb := p_bundle - 'signature';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_bundle IS NULL OR p_bundle ->> 'format' <> 'settings-transfer/1' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/format', 'invalid', 'a settings-transfer/1 bundle is required.')));
  END IF;
  IF public.settings_transfer_sign(payload) IS NOT NULL
     AND (p_bundle ->> 'signature') IS DISTINCT FROM public.settings_transfer_sign(payload) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/signature', 'invalid', 'bundle signature does not match; tampered bundles are refused.')));
  END IF;
  FOR item IN SELECT e FROM jsonb_array_elements(coalesce(p_bundle -> 'items', '[]'::jsonb)) e LOOP
    SELECT * INTO reg FROM public.settings_registry WHERE key = item ->> 'key';
    IF NOT FOUND OR reg.sensitive OR coalesce((item ->> 'redacted')::boolean, false)
       OR reg.key = 'settings.transfer_signing_key' THEN
      skipped := skipped || (item ->> 'key'); CONTINUE;
    END IF;
    err := public.settings_schema_check(reg.key, item -> 'value');
    IF err IS NOT NULL THEN skipped := skipped || reg.key; CONTINUE; END IF;
    SELECT jsonb_build_object('value', value) INTO before FROM public.settings WHERE key = reg.key;
    IF before IS NOT NULL AND (before -> 'value') = (item -> 'value') THEN CONTINUE; END IF;
    INSERT INTO public.settings (key, value, description, updated_by, updated_at, version)
    VALUES (reg.key, item -> 'value', reg.description, public.app_actor(), clock_timestamp(), 1)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
      updated_at = EXCLUDED.updated_at, version = public.settings.version + 1;
    PERFORM public.log_audit_write('setting_update', 'setting', reg.key, before,
      jsonb_build_object('key', reg.key, 'scope', 'global', 'value', item -> 'value', 'via', 'settings_transfer'),
      btrim(p_reason));
    changed := changed + 1;
  END LOOP;
  FOR item IN SELECT e FROM jsonb_array_elements(coalesce(p_bundle -> 'scoped', '[]'::jsonb)) e LOOP
    SELECT * INTO reg FROM public.settings_registry WHERE key = item ->> 'key';
    IF NOT FOUND OR reg.sensitive OR coalesce((item ->> 'redacted')::boolean, false) THEN
      skipped := skipped || (item ->> 'key'); CONTINUE;
    END IF;
    err := public.settings_schema_check(reg.key, item -> 'value');
    IF err IS NOT NULL OR NOT ((item ->> 'scope') = ANY (reg.scopes)) THEN
      skipped := skipped || reg.key; CONTINUE;
    END IF;
    SELECT jsonb_build_object('value', value) INTO before FROM public.settings_scoped
     WHERE key = reg.key AND scope = item ->> 'scope'
       AND scope_project IS NOT DISTINCT FROM nullif(item ->> 'project', '')
       AND scope_user IS NOT DISTINCT FROM nullif(item ->> 'user', '')::uuid
       AND scope_device IS NOT DISTINCT FROM nullif(item ->> 'device', '');
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by, version)
    VALUES (reg.key, item ->> 'scope', nullif(item ->> 'project', ''),
      nullif(item ->> 'user', '')::uuid, nullif(item ->> 'device', ''),
      item -> 'value', public.app_actor(), 1) ON CONFLICT DO NOTHING;
    UPDATE public.settings_scoped SET value = item -> 'value', updated_by = public.app_actor(),
      updated_at = clock_timestamp(), version = version + 1
     WHERE key = reg.key AND scope = item ->> 'scope'
       AND scope_project IS NOT DISTINCT FROM nullif(item ->> 'project', '')
       AND scope_user IS NOT DISTINCT FROM nullif(item ->> 'user', '')::uuid
       AND scope_device IS NOT DISTINCT FROM nullif(item ->> 'device', '');
    PERFORM public.log_audit_write('setting_update', 'setting', reg.key, before,
      jsonb_build_object('key', reg.key, 'scope', item ->> 'scope', 'value', item -> 'value', 'via', 'settings_transfer'),
      btrim(p_reason));
    changed := changed + 1;
  END LOOP;
  INSERT INTO public.settings_transfer_log (direction, keys_total, keys_changed, actor_id)
  VALUES ('import', jsonb_array_length(coalesce(p_bundle -> 'items', '[]'::jsonb)), changed, public.app_actor());
  RETURN jsonb_build_object('changed', changed, 'skipped', skipped,
    'redacted_keys', coalesce(p_bundle -> 'redacted_keys', '[]'::jsonb));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_transfer_export_json()','settings_transfer_preview_json(jsonb)',
    'admin_import_settings(jsonb,text)','admin_create_settings_transfer_key(text)',
    'settings_transfer_sign(jsonb)','settings_transfer_redact(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_transfer_applied', 'workflow', NULL, jsonb_build_object('migration', 999602),
        'Settings transfer through database doors (migration 999602).');
