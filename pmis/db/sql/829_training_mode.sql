-- 0829: Training mode banner (N-095, part 1). Reading to confirm with Ahmed: a switch that shows a clear "Training mode" banner on every screen. It changes nothing else.
--
-- WHAT THIS ADDS. A guarded setting ui.training_mode = {"on": false, "text_en": "", "text_ar": ""} (like 0402). Everyone signed in reads it; only a System Admin changes it.
--   1. training_mode_public(): the value for the banner (on and the two texts). Needs a signed-in actor.
--   2. training_mode_state(): the Settings read door (value, version, can_edit, updated_by, updated_at).
--   3. admin_set_training_mode(p_on, p_text_en, p_text_ar, p_reason, p_version): System Admin only, reason of 3+ characters, If-Match, texts of 200 characters at most,
--      one audit row training_mode_update with before and after. The step-up is enforced by the API (PUT /settings/training-mode).
-- No table, no permission change, no data separation and no change to mail or notifications. Additive.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('ui.training_mode', '{"on": false, "text_en": "", "text_ar": ""}'::jsonb, 'N-095 (0829): training mode banner. Changed only through admin_set_training_mode.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_training_mode ON settings;
DROP TRIGGER IF EXISTS b_settings_training_mode_update ON settings;
DROP TRIGGER IF EXISTS b_settings_training_mode_delete ON settings;
CREATE TRIGGER b_settings_training_mode BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ui.training_mode') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_training_mode_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.training_mode' OR NEW.key = 'ui.training_mode') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_training_mode_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.training_mode') EXECUTE FUNCTION settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as "off, no text".
CREATE OR REPLACE FUNCTION training_mode_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.training_mode';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'on', coalesce(jsonb_typeof(v -> 'on') = 'boolean' AND (v ->> 'on')::boolean, false),
    'text_en', CASE WHEN jsonb_typeof(v -> 'text_en') = 'string' THEN left(v ->> 'text_en', 200) ELSE '' END,
    'text_ar', CASE WHEN jsonb_typeof(v -> 'text_ar') = 'string' THEN left(v ->> 'text_ar', 200) ELSE '' END);
END $$;

CREATE OR REPLACE FUNCTION training_mode_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.training_mode_value();
END $$;

CREATE OR REPLACE FUNCTION training_mode_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ui.training_mode';
  RETURN public.training_mode_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ui.training_mode'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_training_mode(p_on boolean, p_text_en text, p_text_ar text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb; en text := btrim(coalesce(p_text_en, '')); ar text := btrim(coalesce(p_text_ar, ''));
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the training mode.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_on IS NULL THEN PERFORM public.wfe_err1('/on', 'required', 'Say whether the training mode is on.'); END IF;
  IF length(en) > 200 THEN PERFORM public.wfe_err1('/text_en', 'too_long', 'Use 200 characters at most.'); END IF;
  IF length(ar) > 200 THEN PERFORM public.wfe_err1('/text_ar', 'too_long', 'Use 200 characters at most.'); END IF;
  IF en ~ '[\x00-\x08\x0b\x0c\x0e-\x1f]' OR ar ~ '[\x00-\x08\x0b\x0c\x0e-\x1f]' THEN PERFORM public.wfe_err1('/text_en', 'invalid', 'The text has a character that is not allowed.'); END IF;
  clean := jsonb_build_object('on', p_on, 'text_en', en, 'text_ar', ar);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ui.training_mode', '{"on": false, "text_en": "", "text_ar": ""}'::jsonb, 'N-095 (0829): training mode banner. Changed only through admin_set_training_mode.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ui.training_mode' FOR UPDATE;
  cur := public.training_mode_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.training_mode_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the training mode in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ui.training_mode';
  res := public.training_mode_state();
  PERFORM public.log_audit_write('training_mode_update', 'setting', 'ui.training_mode', before, clean, btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['training_mode_value()', 'training_mode_public()', 'training_mode_state()', 'admin_set_training_mode(boolean,text,text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION training_mode_public(), training_mode_state(), admin_set_training_mode(boolean, text, text, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('training_mode_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ui.training_mode', 'read', 'training_mode_state', 'write', 'admin_set_training_mode', 'audit', jsonb_build_array('training_mode_update')),
        'N-095: training mode banner, off by default (migration 0829). Reading to confirm with Ahmed.');
