-- 8910_m365_sso_door (GAP2-05): the Settings door for the Microsoft 365 / Entra ID preset.
-- Mirror: apps/api/prisma/migrations/8910_m365_sso_door/migration.sql (kept byte-identical).
-- The preset lives in the setting security.m365_sso (seeded OFF by 8109, value unchanged here). Until now nothing could read or
-- change it. Two definer functions give Settings > Security > Identity its read and its audited change:
--   m365_sso_state()                          the preset, its version and whether the caller may change it
--   admin_set_m365_sso(jsonb, text, integer)  System Admin only, reason, If-Match, change-only, one audit row m365_sso_update
-- The preset records the Entra tenant and which carriers (OIDC 0906, SAML 4264, SCIM 4296) it is meant for; it does not switch a
-- carrier on by itself. No table, no permission key. EXECUTE goes to pmis_app only (plus the definer owner).

CREATE OR REPLACE FUNCTION m365_sso_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; is_sa boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  is_sa := coalesce(public.app_actor_is_system_admin(), false);
  IF NOT (is_sa OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.m365_sso';
  RETURN jsonb_build_object(
    'config', coalesce(s.value, '{"enabled": false, "tenant_id": "", "issuer_template": "https://login.microsoftonline.com/{tenant}/v2.0", "oidc_enabled": false, "saml_enabled": false, "scim_enabled": false, "jit_provision": false, "allowed_domains": []}'::jsonb),
    'version', public.settings_etag('security.m365_sso'), 'updated_at', s.updated_at, 'can_edit', is_sa);
END $$;

CREATE OR REPLACE FUNCTION admin_set_m365_sso(p_config jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; cur jsonb; before_cfg jsonb; res jsonb; d text; doms text[]; cfg jsonb; b text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the Microsoft 365 preset.')); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The preset is an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled', 'tenant_id', 'issuer_template', 'oidc_enabled', 'saml_enabled', 'scim_enabled', 'jit_provision', 'allowed_domains') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown key ' || k || '.')); END IF;
  END LOOP;
  FOREACH b IN ARRAY ARRAY['enabled', 'oidc_enabled', 'saml_enabled', 'scim_enabled', 'jit_provision'] LOOP
    IF jsonb_typeof(p_config -> b) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', b || ' is true or false.')); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'tenant_id') IS DISTINCT FROM 'string' OR (p_config ->> 'tenant_id') !~ '^([A-Za-z0-9][A-Za-z0-9.-]{0,98}[A-Za-z0-9])?$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The tenant is its id (GUID) or its domain, or empty.')); END IF;
  IF jsonb_typeof(p_config -> 'issuer_template') IS DISTINCT FROM 'string' OR (p_config ->> 'issuer_template') !~ '^https://[^/[:space:]]+.*\{tenant\}.*$'
     OR char_length(p_config ->> 'issuer_template') > 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The issuer template is an https URL that contains {tenant}.')); END IF;
  IF jsonb_typeof(p_config -> 'allowed_domains') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'allowed_domains is a list.')); END IF;
  SELECT coalesce(array_agg(DISTINCT lower(btrim(x)) ORDER BY lower(btrim(x))), ARRAY[]::text[]) INTO doms
    FROM jsonb_array_elements_text(p_config -> 'allowed_domains') x WHERE btrim(x) <> '';
  FOREACH d IN ARRAY doms LOOP
    IF d !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' OR char_length(d) > 253 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Allowed domains are plain domain names such as example.com.')); END IF;
  END LOOP;
  IF cardinality(doms) > 50 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'At most 50 allowed domains.')); END IF;
  IF (p_config ->> 'enabled')::boolean AND (p_config ->> 'tenant_id') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Turning the preset on needs the tenant.')); END IF;
  IF NOT (p_config ->> 'enabled')::boolean AND ((p_config ->> 'oidc_enabled')::boolean OR (p_config ->> 'saml_enabled')::boolean
       OR (p_config ->> 'scim_enabled')::boolean) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A carrier can be chosen only while the preset is on.')); END IF;
  cfg := jsonb_build_object('enabled', (p_config ->> 'enabled')::boolean, 'tenant_id', p_config ->> 'tenant_id',
    'issuer_template', p_config ->> 'issuer_template', 'oidc_enabled', (p_config ->> 'oidc_enabled')::boolean,
    'saml_enabled', (p_config ->> 'saml_enabled')::boolean, 'scim_enabled', (p_config ->> 'scim_enabled')::boolean,
    'jit_provision', (p_config ->> 'jit_provision')::boolean, 'allowed_domains', to_jsonb(doms));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.m365_sso', '{"enabled": false, "tenant_id": "", "issuer_template": "https://login.microsoftonline.com/{tenant}/v2.0", "oidc_enabled": false, "saml_enabled": false, "scim_enabled": false, "jit_provision": false, "allowed_domains": []}'::jsonb,
          'Microsoft 365 / Entra ID preset for SSO (OIDC/SAML) and SCIM provisioning. Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.m365_sso' FOR UPDATE;
  cur := public.m365_sso_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := cur -> 'config';
  IF before_cfg = cfg THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the preset in force.')); END IF;
  UPDATE public.settings SET value = cfg, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'security.m365_sso';
  res := public.m365_sso_state();
  PERFORM public.log_audit_write('m365_sso_update', 'setting', 'security.m365_sso', before_cfg, cfg, btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['m365_sso_state()', 'admin_set_m365_sso(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION m365_sso_state(), admin_set_m365_sso(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

-- A generic writer cannot bypass the door: the setting changes only through admin_set_m365_sso (as 8066 does for wiki.pages).
DROP TRIGGER IF EXISTS b_settings_m365_sso ON settings;
DROP TRIGGER IF EXISTS b_settings_m365_sso_update ON settings;
DROP TRIGGER IF EXISTS b_settings_m365_sso_delete ON settings;
CREATE TRIGGER b_settings_m365_sso BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.m365_sso') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_m365_sso_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.m365_sso' OR NEW.key = 'security.m365_sso') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_m365_sso_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.m365_sso') EXECUTE FUNCTION settings_guarded_keys();
