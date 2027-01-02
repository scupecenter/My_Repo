-- 202701021228_site_templates (FT-20): the site templates library. A named set of the new-site fields that are the same for a kind of site (type, region, scenario, scope flags,
-- phase, batch ...). Picking a template on the New site form pre-fills the EMPTY fields only; nothing is saved until the person saves the draft, and the draft goes through
-- the same site_new_clean validation, the same L1 entry and L2 approval as any new site. A template never carries identity (Site ID, names, owner site, coordinates, address,
-- survey date) and never creates a site. OFF by default: the library is empty until a System Admin adds a template.
-- Mirror: apps/api/prisma/migrations/202701021228_site_templates/migration.sql (byte-identical).
--
-- Storage: the setting `site.templates` {version, templates:[{id, name, name_ar, enabled, values}]}, no table (as `pick.fills`, `derive.rules`).
-- Guard: the key is protected by settings_guarded_keys (as every other single-door setting), so no direct INSERT, UPDATE or DELETE by the application role can bypass the writer's validation.
-- Readers: site_templates_json() (the Settings screen: all templates, version) and site_templates_options() (the form: only enabled templates, values only).
-- Writer: admin_save_site_templates(config, reason, version): System Admin or admin.settings edit, reason, If-Match; every template's values are checked by the existing
-- site_new_clean_core (the rules of the form), so a saved template can never hold a value the form would refuse; audited `site_templates_update`.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('site.templates', '{"version": 0, "templates": []}'::jsonb,
        'Site templates library: named sets of new-site fields that pre-fill the New site form (see migration 8027). Off until a template is added.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_site_templates ON settings;
DROP TRIGGER IF EXISTS b_settings_site_templates_update ON settings;
DROP TRIGGER IF EXISTS b_settings_site_templates_delete ON settings;
CREATE TRIGGER b_settings_site_templates BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'site.templates') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_site_templates_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'site.templates' OR NEW.key = 'site.templates') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_site_templates_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'site.templates') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION site_templates_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' AND public.app_ctx_get('via') IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object(
    'templates', coalesce((SELECT s.value -> 'templates' FROM public.settings s WHERE s.key = 'site.templates'), '[]'::jsonb),
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'site.templates'), 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'site.templates'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'site.templates')));
END $$;

-- What the New site form offers: the enabled templates only. Template values are not private (no identity, no contact data).
CREATE OR REPLACE FUNCTION site_templates_options() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' AND public.app_ctx_get('via') IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(t - 'enabled' ORDER BY lower(t ->> 'name')), '[]'::jsonb)
  FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'templates', '[]'::jsonb)) t
  WHERE s.key = 'site.templates' AND coalesce((t ->> 'enabled')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION admin_save_site_templates(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; t jsonb; i int := 0; kk text; chk jsonb; e jsonb; names text[] := ARRAY[]::text[]; ids text[] := ARRAY[]::text[];
  clean jsonb := '[]'::jsonb; vals jsonb; ok_keys text[] := ARRAY['region_id', 'cluster_code', 'delivery_scenario', 'site_scenario', 'site_type', 'project_phase', 'delivery_batch',
    'cw_delivery_model', 'scope_tower_erection', 'scope_site_adaption', 'scope_gecol_power', 'scope_hlc_fiber', 'scope_te_full', 'scope_te_ip_router_only', 'overall_status', 'sub_region'];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'site.templates' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'site.templates';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' OR jsonb_typeof(p_config -> 'templates') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with the list of templates.')));
  END IF;
  IF jsonb_array_length(p_config -> 'templates') > 50 THEN errs := errs || public.reg_err_item('/templates', 'too_many', 'At most 50 templates.'); END IF;
  FOR t IN SELECT * FROM jsonb_array_elements(p_config -> 'templates') LOOP
    IF jsonb_typeof(t) <> 'object' THEN
      errs := errs || public.reg_err_item('/templates/' || i, 'invalid', 'A template is an object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(t) LOOP
        IF kk NOT IN ('id', 'name', 'name_ar', 'enabled', 'values') THEN errs := errs || public.reg_err_item('/templates/' || i || '/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF coalesce(t ->> 'id', '') !~ '^[a-z0-9][a-z0-9_-]{0,39}$' THEN errs := errs || public.reg_err_item('/templates/' || i || '/id', 'invalid', 'Lower-case letters, digits, dash or underscore, up to 40.');
      ELSIF (t ->> 'id') = ANY (ids) THEN errs := errs || public.reg_err_item('/templates/' || i || '/id', 'duplicate', 'One template per id.');
      ELSE ids := ids || (t ->> 'id'); END IF;
      IF jsonb_typeof(t -> 'name') IS DISTINCT FROM 'string' OR char_length(btrim(t ->> 'name')) NOT BETWEEN 1 AND 60 THEN errs := errs || public.reg_err_item('/templates/' || i || '/name', 'required', 'A name of 1 to 60 characters.');
      ELSIF lower(btrim(t ->> 'name')) = ANY (names) THEN errs := errs || public.reg_err_item('/templates/' || i || '/name', 'duplicate', 'One template per name.');
      ELSE names := names || lower(btrim(t ->> 'name')); END IF;
      IF t ? 'name_ar' AND jsonb_typeof(t -> 'name_ar') NOT IN ('string', 'null') THEN errs := errs || public.reg_err_item('/templates/' || i || '/name_ar', 'invalid', 'Text or empty.');
      ELSIF jsonb_typeof(t -> 'name_ar') = 'string' AND char_length(t ->> 'name_ar') > 60 THEN errs := errs || public.reg_err_item('/templates/' || i || '/name_ar', 'invalid', 'At most 60 characters.'); END IF;
      IF jsonb_typeof(t -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/templates/' || i || '/enabled', 'required', 'true or false.'); END IF;
      vals := t -> 'values';
      IF jsonb_typeof(vals) IS DISTINCT FROM 'object' OR vals = '{}'::jsonb THEN
        errs := errs || public.reg_err_item('/templates/' || i || '/values', 'required', 'At least one field value.');
      ELSE
        FOR kk IN SELECT jsonb_object_keys(vals) LOOP
          IF NOT (kk = ANY (ok_keys)) THEN errs := errs || public.reg_err_item('/templates/' || i || '/values/' || kk, 'unknown_field', 'A template carries no identity, name, owner, coordinates, address or date.'); END IF;
        END LOOP;
        IF NOT EXISTS (SELECT 1 FROM jsonb_object_keys(vals) k WHERE NOT (k = ANY (ok_keys))) THEN
          -- the rules of the form decide the values (the Site ID is a stand-in, never stored)
          chk := public.site_new_clean_core(vals || jsonb_build_object('site_code', 'ZZ-TPL-CHECK'), NULL);
          FOR e IN SELECT * FROM jsonb_array_elements(coalesce(chk -> 'errors', '[]'::jsonb)) LOOP
            IF (e ->> 'field') = 'site_code' THEN CONTINUE; END IF;
            IF (e ->> 'field') = 'region' AND NOT (vals ? 'region_id') THEN CONTINUE; END IF;
            IF (e ->> 'field') = ANY (ARRAY(SELECT jsonb_object_keys(vals)) || ARRAY['region']) THEN
              errs := errs || public.reg_err_item('/templates/' || i || '/values/' || (e ->> 'field'), coalesce(e ->> 'code', 'invalid'), coalesce(e ->> 'message', 'Not accepted by the New site form.'));
            END IF;
          END LOOP;
          IF jsonb_array_length(errs) = 0 THEN
            vals := coalesce(chk -> 'clean', '{}'::jsonb) - 'site_code';
          END IF;
        END IF;
      END IF;
      clean := clean || jsonb_build_array(jsonb_build_object('id', t ->> 'id', 'name', btrim(t ->> 'name'), 'name_ar', nullif(btrim(coalesce(t ->> 'name_ar', '')), ''),
        'enabled', coalesce((t ->> 'enabled')::boolean, false), 'values', coalesce(vals, '{}'::jsonb)));
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := public.site_templates_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('site.templates', jsonb_build_object('templates', clean, 'version', v + 1),
          'Site templates library: named sets of new-site fields that pre-fill the New site form (see migration 8027). Off until a template is added.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.site_templates_json();
  PERFORM public.log_audit_write('site_templates_update', 'setting', 'site.templates', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;
GRANT SELECT ON audit_log TO sham_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_templates_json()', 'site_templates_options()', 'admin_save_site_templates(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
  END LOOP;
END $$;
