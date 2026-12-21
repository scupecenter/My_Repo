-- 12230: standard system footer (contract 0.15.12230), Settings > Client Setup > System footer.
-- Mirror: db/sql/12230_system_footer.sql (kept byte-identical).
--
-- The footer always reads: © {current year} Sham. Sham is the fixed identifier and is deliberately
-- not a setting; the year is derived at read/render time and is not stored. Neither can be changed
-- through Settings, the API, or the system.footer value: unknown fields are refused on write and
-- stripped on read. Beside the notice are real links to Terms, Privacy, Security, Support,
-- Documentation, System status, Cookie preferences, and Do not share my personal information,
-- plus the system version. Each link opens a complete built-in page by default; an admin may set
-- a responsible entity, contact details, jurisdiction, effective date, surface visibility, link
-- visibility, an https external URL, and bilingual titles/bodies. No new table or permission key:
-- one guarded setting (system.footer), registered in the central settings registry, written only
-- through admin_set_system_footer (settings edit for all regions, reason, step-up in the API,
-- If-Match, audit). The public read serves only visible links and no internal health detail.

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

CREATE OR REPLACE FUNCTION system_footer_link_default() RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('visible', true, 'url', '', 'title_en', '', 'title_ar', '', 'body_en', '', 'body_ar', '');
$$;

CREATE OR REPLACE FUNCTION system_footer_default() RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'responsible_entity_en', '', 'responsible_entity_ar', '',
    'contact_email', '', 'contact_url', '',
    'jurisdiction_en', '', 'jurisdiction_ar', '', 'effective_date', '',
    'show_on_login', true, 'show_in_settings', true, 'show_in_reports', true,
    'links', jsonb_build_object(
      'terms', public.system_footer_link_default(),
      'privacy', public.system_footer_link_default(),
      'security', public.system_footer_link_default(),
      'support', public.system_footer_link_default(),
      'documentation', public.system_footer_link_default(),
      'status', public.system_footer_link_default(),
      'cookies', public.system_footer_link_default(),
      'do_not_share', public.system_footer_link_default()));
$$;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('system.footer', public.system_footer_default(),
        '12230: standard system footer of Settings > Client Setup. Sham and the current year are fixed and are not stored here. Changed only through admin_set_system_footer.',
        now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_system_footer ON settings;
DROP TRIGGER IF EXISTS b_settings_system_footer_update ON settings;
DROP TRIGGER IF EXISTS b_settings_system_footer_delete ON settings;
CREATE TRIGGER b_settings_system_footer BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'system.footer') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_system_footer_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'system.footer' OR NEW.key = 'system.footer') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_system_footer_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'system.footer') EXECUTE FUNCTION settings_guarded_keys();

-- Clean/validate one footer value. Strict mode is the write door: unknown fields (including any
-- attempted identifier/year override), wrong types, unsafe URLs, and overlong text are refused.
-- Read mode is defensive: the same shape is returned with unsafe or malformed pieces defaulted.
CREATE OR REPLACE FUNCTION system_footer_clean(p_value jsonb, p_strict boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v jsonb := CASE WHEN jsonb_typeof(p_value) = 'object' THEN p_value ELSE '{}'::jsonb END;
  links jsonb := CASE WHEN jsonb_typeof(v -> 'links') = 'object' THEN v -> 'links' ELSE '{}'::jsonb END;
  clean_links jsonb := '{}'::jsonb;
  k text; item jsonb; url text; title_en text; title_ar text; body_en text; body_ar text;
  entity_en text; entity_ar text; email text; contact_url text; jur_en text; jur_ar text; eff text;
BEGIN
  IF p_strict THEN
    IF jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the system footer settings.'); END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(v) AS x(key) WHERE x.key NOT IN
      ('responsible_entity_en','responsible_entity_ar','contact_email','contact_url','jurisdiction_en','jurisdiction_ar','effective_date','show_on_login','show_in_settings','show_in_reports','links'))
    THEN PERFORM public.wfe_err1('/value', 'unknown_field', 'The footer identifier and year are fixed and cannot be set.'); END IF;
    IF jsonb_typeof(v -> 'links') <> 'object' THEN PERFORM public.wfe_err1('/links', 'invalid', 'Send every footer link.'); END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(links) AS x(key) WHERE x.key NOT IN
      ('terms','privacy','security','support','documentation','status','cookies','do_not_share'))
    THEN PERFORM public.wfe_err1('/links', 'unknown_field', 'Unknown footer link.'); END IF;
  END IF;

  entity_en := btrim(coalesce(v ->> 'responsible_entity_en', ''));
  entity_ar := btrim(coalesce(v ->> 'responsible_entity_ar', ''));
  email := btrim(coalesce(v ->> 'contact_email', ''));
  contact_url := btrim(coalesce(v ->> 'contact_url', ''));
  jur_en := btrim(coalesce(v ->> 'jurisdiction_en', ''));
  jur_ar := btrim(coalesce(v ->> 'jurisdiction_ar', ''));
  eff := btrim(coalesce(v ->> 'effective_date', ''));

  IF p_strict THEN
    IF char_length(entity_en) > 120 OR entity_en ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/responsible_entity_en', 'invalid', 'Use 120 characters at most.'); END IF;
    IF char_length(entity_ar) > 120 OR entity_ar ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/responsible_entity_ar', 'invalid', 'Use 120 characters at most.'); END IF;
    IF email <> '' AND email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN PERFORM public.wfe_err1('/contact_email', 'invalid', 'Use a valid contact email.'); END IF;
    IF contact_url <> '' AND contact_url !~ '^https://[^[:space:]]+$' THEN PERFORM public.wfe_err1('/contact_url', 'invalid', 'Use an https contact address.'); END IF;
    IF char_length(jur_en) > 120 OR jur_en ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/jurisdiction_en', 'invalid', 'Use 120 characters at most.'); END IF;
    IF char_length(jur_ar) > 120 OR jur_ar ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/jurisdiction_ar', 'invalid', 'Use 120 characters at most.'); END IF;
    IF eff <> '' THEN
      BEGIN
        IF eff !~ '^\d{4}-\d{2}-\d{2}$' OR extract(year FROM eff::date) NOT BETWEEN 2000 AND 2100 THEN
          PERFORM public.wfe_err1('/effective_date', 'invalid', 'Use a real date like 2026-12-15.');
        END IF;
      EXCEPTION WHEN others THEN
        PERFORM public.wfe_err1('/effective_date', 'invalid', 'Use a real date like 2026-12-15.');
      END;
    END IF;
    IF jsonb_typeof(v -> 'show_on_login') <> 'boolean' OR jsonb_typeof(v -> 'show_in_settings') <> 'boolean' OR jsonb_typeof(v -> 'show_in_reports') <> 'boolean'
    THEN PERFORM public.wfe_err1('/show_on_login', 'invalid', 'Choose where the footer shows.'); END IF;
  ELSE
    entity_en := CASE WHEN entity_en ~ '[[:cntrl:]]' THEN '' ELSE left(entity_en, 120) END;
    entity_ar := CASE WHEN entity_ar ~ '[[:cntrl:]]' THEN '' ELSE left(entity_ar, 120) END;
    email := CASE WHEN email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN left(email, 120) ELSE '' END;
    contact_url := CASE WHEN contact_url ~ '^https://[^[:space:]]+$' THEN left(contact_url, 500) ELSE '' END;
    jur_en := CASE WHEN jur_en ~ '[[:cntrl:]]' THEN '' ELSE left(jur_en, 120) END;
    jur_ar := CASE WHEN jur_ar ~ '[[:cntrl:]]' THEN '' ELSE left(jur_ar, 120) END;
    IF eff ~ '^\d{4}-\d{2}-\d{2}$' THEN
      BEGIN
        IF extract(year FROM eff::date) NOT BETWEEN 2000 AND 2100 THEN eff := ''; END IF;
      EXCEPTION WHEN others THEN eff := '';
      END;
    ELSE eff := ''; END IF;
  END IF;

  FOREACH k IN ARRAY ARRAY['terms','privacy','security','support','documentation','status','cookies','do_not_share'] LOOP
    item := CASE WHEN jsonb_typeof(links -> k) = 'object' THEN links -> k ELSE '{}'::jsonb END;
    url := btrim(coalesce(item ->> 'url', ''));
    title_en := btrim(coalesce(item ->> 'title_en', ''));
    title_ar := btrim(coalesce(item ->> 'title_ar', ''));
    body_en := btrim(coalesce(item ->> 'body_en', ''));
    body_ar := btrim(coalesce(item ->> 'body_ar', ''));
    IF p_strict THEN
      IF jsonb_typeof(links -> k) <> 'object' THEN PERFORM public.wfe_err1('/links/' || k, 'invalid', 'Send this footer link.'); END IF;
      IF EXISTS (SELECT 1 FROM jsonb_object_keys(item) AS x(key) WHERE x.key NOT IN ('visible','url','title_en','title_ar','body_en','body_ar'))
      THEN PERFORM public.wfe_err1('/links/' || k, 'unknown_field', 'Unknown footer link field.'); END IF;
      IF jsonb_typeof(item -> 'visible') <> 'boolean' THEN PERFORM public.wfe_err1('/links/' || k || '/visible', 'invalid', 'Choose whether this link shows.'); END IF;
      IF url <> '' AND url !~ '^https://[^[:space:]]+$' THEN PERFORM public.wfe_err1('/links/' || k || '/url', 'invalid', 'Use an https address or leave it empty for the built-in page.'); END IF;
      IF char_length(title_en) > 120 OR title_en ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/links/' || k || '/title_en', 'invalid', 'Use 120 characters at most.'); END IF;
      IF char_length(title_ar) > 120 OR title_ar ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/links/' || k || '/title_ar', 'invalid', 'Use 120 characters at most.'); END IF;
      IF char_length(body_en) > 20000 OR body_en ~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN PERFORM public.wfe_err1('/links/' || k || '/body_en', 'invalid', 'Use 20000 characters at most.'); END IF;
      IF char_length(body_ar) > 20000 OR body_ar ~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]' THEN PERFORM public.wfe_err1('/links/' || k || '/body_ar', 'invalid', 'Use 20000 characters at most.'); END IF;
    ELSE
      url := CASE WHEN url ~ '^https://[^[:space:]]+$' THEN left(url, 500) ELSE '' END;
      title_en := CASE WHEN title_en ~ '[[:cntrl:]]' THEN '' ELSE left(title_en, 120) END;
      title_ar := CASE WHEN title_ar ~ '[[:cntrl:]]' THEN '' ELSE left(title_ar, 120) END;
      body_en := left(body_en, 20000);
      body_ar := left(body_ar, 20000);
    END IF;
    clean_links := clean_links || jsonb_build_object(k, jsonb_build_object(
      'visible', coalesce(jsonb_typeof(item -> 'visible') <> 'boolean' OR (item ->> 'visible')::boolean, true),
      'url', url, 'title_en', title_en, 'title_ar', title_ar, 'body_en', body_en, 'body_ar', body_ar));
  END LOOP;

  RETURN jsonb_build_object(
    'responsible_entity_en', entity_en, 'responsible_entity_ar', entity_ar,
    'contact_email', email, 'contact_url', contact_url,
    'jurisdiction_en', jur_en, 'jurisdiction_ar', jur_ar, 'effective_date', eff,
    'show_on_login', coalesce(jsonb_typeof(v -> 'show_on_login') <> 'boolean' OR (v ->> 'show_on_login')::boolean, true),
    'show_in_settings', coalesce(jsonb_typeof(v -> 'show_in_settings') <> 'boolean' OR (v ->> 'show_in_settings')::boolean, true),
    'show_in_reports', coalesce(jsonb_typeof(v -> 'show_in_reports') <> 'boolean' OR (v ->> 'show_in_reports')::boolean, true),
    'links', clean_links);
END $$;

CREATE OR REPLACE FUNCTION system_footer_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'system.footer';
  RETURN public.system_footer_clean(coalesce(v, public.system_footer_default()), false);
END $$;

-- Signed-in settings read: every link (including hidden ones) for the settings screen.
CREATE OR REPLACE FUNCTION system_footer_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.settings WHERE key = 'system.footer';
  RETURN public.system_footer_value() || jsonb_build_object(
    'identifier', 'Sham',
    'year', extract(year FROM current_date)::integer,
    'updated_at', CASE WHEN r.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(r.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(r.updated_by), 'null'::jsonb),
    'version', public.settings_etag('system.footer'),
    'can_edit', coalesce(public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL, false));
END $$;

-- Public read for sign-in and the built-in legal pages: visible links only, no internal detail.
CREATE OR REPLACE FUNCTION system_footer_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.system_footer_value(); visible_links jsonb := '{}'::jsonb; k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['terms','privacy','security','support','documentation','status','cookies','do_not_share'] LOOP
    IF coalesce((v -> 'links' -> k ->> 'visible')::boolean, true) THEN
      visible_links := visible_links || jsonb_build_object(k, v -> 'links' -> k);
    END IF;
  END LOOP;
  RETURN (v - 'links') || jsonb_build_object(
    'identifier', 'Sham',
    'year', extract(year FROM current_date)::integer,
    'links', visible_links,
    'version', public.settings_etag('system.footer'));
END $$;

CREATE OR REPLACE FUNCTION admin_set_system_footer(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  clean := public.system_footer_clean(p_value, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('system.footer', clean, '12230: standard system footer. Sham and the current year are fixed and are not stored here. Changed only through admin_set_system_footer.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'system.footer' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('system.footer') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.system_footer_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the system footer settings.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'system.footer';
  PERFORM public.log_audit_write('system_footer_update', 'setting', 'system.footer', before, clean, btrim(p_reason));
  RETURN public.system_footer_state();
END $$;

-- Central settings registry declaration (9639): one row, global scope, owner door and screen.
-- Guarded: migration folders run in name order, so 12230 replays before the registry (9639)
-- on a fresh install; 9969 declares the key there, and on an existing install this insert runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('system.footer', 'client_setup', 'object', public.system_footer_default(), 'admin_set_system_footer', '/settings/client-setup/footer',
   'Standard system footer: fixed Sham notice with the current year, legal/support/status links, built-in pages, and bilingual custom text. Sham and the year are not settings.',
   'system footer (12230): guarded setting declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["responsible_entity_en","responsible_entity_ar","contact_email","contact_url","jurisdiction_en","jurisdiction_ar","effective_date","show_on_login","show_in_settings","show_in_reports","links"]}'::jsonb,
   '{"control":"json","section":"client-setup/footer","label_en":"System footer","label_ar":"تذييل النظام","order":102}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/login","en":"Sign-in footer","ar":"تذييل الدخول"},{"surface":"web","route":"/admin/settings/client-setup/footer","en":"Footer settings","ar":"إعدادات التذييل"},{"surface":"web","route":"/reports","en":"Reports and print footer","ar":"تذييل التقارير والطباعة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['system_footer_link_default()', 'system_footer_default()', 'system_footer_clean(jsonb,boolean)', 'system_footer_value()', 'system_footer_state()', 'system_footer_public()', 'admin_set_system_footer(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION system_footer_state(), system_footer_public(), admin_set_system_footer(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('system_footer_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12230, 'setting', 'system.footer', 'identifier', 'Sham',
          'links', jsonb_build_array('terms','privacy','security','support','documentation','status','cookies','do_not_share')),
        'Standard system footer with fixed Sham notice and current year (migration 12230).');
