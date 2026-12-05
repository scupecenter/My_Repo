-- 2731_kb_setting: the Knowledge Base switch in Settings (N-135). Setting knowledge_base.settings: {"enabled": false, "help_button": true}.
-- Mirror: db/sql/2731_kb_setting.sql (kept identical to prisma/migrations/2731_kb_setting/migration.sql).
-- Depends on 2730 (kb_enabled() reads this key) and 0072 (settings_guarded_keys()).
-- Decision (Instinct as tech lead): the module is OFF until a System Admin turns it on. `help_button` (default on) shows the "Help" button on a screen that
-- has a published page linked to it; it only matters while the module is on.
-- Same rule as registers.copy_max_sites (1415): every signed-in user reads; a System Admin or an all-regions delegate of settings edit changes it, with a
-- reason and If-Match, audited as kb_settings_update with before and after. The key is guarded against direct writes. No permission, RLS or workflow change.
CREATE OR REPLACE FUNCTION kb_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; en boolean; hb boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'knowledge_base.settings';
  en := coalesce(s.value #>> '{enabled}' = 'true', false);
  hb := coalesce(s.value #>> '{help_button}' <> 'false', true);
  RETURN jsonb_build_object('enabled', en, 'help_button', hb, 'default_enabled', false, 'default_help_button', true,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('knowledge_base.settings'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_kb_settings(p_enabled boolean, p_help_button boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; pre integer;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'On or off.'))); END IF;
  IF p_help_button IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/help_button', 'required', 'On or off.'))); END IF;
  pre := public.settings_etag('knowledge_base.settings');  -- read before the default row is created, so the first change checks the tag the screen was shown (0)
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('knowledge_base.settings', '{"enabled": false, "help_button": true}'::jsonb, 'The Knowledge Base switch and its Help button (2731).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'knowledge_base.settings' FOR UPDATE;
  cur := public.kb_settings_json();
  IF p_version IS NOT NULL AND p_version <> pre THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'help_button')::boolean = p_help_button THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changed.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'help_button', p_help_button), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'knowledge_base.settings';
  res := public.kb_settings_json();
  PERFORM public.log_audit_write('kb_settings_update', 'setting', 'knowledge_base.settings',
    jsonb_build_object('enabled', cur -> 'enabled', 'help_button', cur -> 'help_button', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('enabled', res -> 'enabled', 'help_button', res -> 'help_button', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_kb ON settings;
DROP TRIGGER IF EXISTS b_settings_kb_update ON settings;
DROP TRIGGER IF EXISTS b_settings_kb_delete ON settings;
CREATE TRIGGER b_settings_kb BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'knowledge_base.settings') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_kb_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'knowledge_base.settings' OR NEW.key = 'knowledge_base.settings') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_kb_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'knowledge_base.settings') EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['kb_settings_json', 'admin_set_kb_settings'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
    END IF;
  END LOOP;
END $$;
