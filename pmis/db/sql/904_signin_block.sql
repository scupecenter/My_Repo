-- 0904: the sign-in block (N-108, block part; part of the security section). The maintenance window of 0894 announces; this
-- change can pause sign-ins. Two independent switches on purpose: an announcement never blocks, a block never announces.
--
-- WHY. Some maintenance needs everyone out. An explicit switch pauses new local sign-ins for everyone except System Admins
-- (they reach the switch and the maintenance itself). A deliberate switch, off by default, never tied to the window: setting a
-- window never blocks anyone, and clearing the block is one audited save.
--
-- WHAT THIS ADDS. A guarded setting security.signin_block = {"enabled": false, "text_en": "", "text_ar": ""} (like 0894).
--   1. signin_block_value(): the sanitised value (a wrong shape reads as "no block").
--   2. signin_block_state(): the admin read (value, version, can_edit, updated_by, updated_at); System Admin only.
--   3. signin_block_public(): the little the sign-in page shows before anyone signs in: enabled and the two texts. Nothing else.
--   4. signin_block_refused(): true while the block is on and the signed context is not a System Admin. The API calls it inside
--      the sign-in transaction, after the password passed, before the session: a refused sign-in raises sign_in_paused (403) and
--      writes no session. Active sessions are untouched: the switch pauses sign-ins, it does not end sessions (ending sessions
--      stays its own audited action on the sessions screens).
--   5. admin_set_signin_block(p_enabled, p_text_en, p_text_ar, p_reason, p_version): System Admin only, reason of 3+ characters,
--      If-Match, texts of 200 characters at most, change-only, one audit row signin_block_update with before and after. The
--      step-up is enforced by the API (PUT /settings/signin-block).
-- No table, no permission change. Additive.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.signin_block', '{"enabled": false, "text_en": "", "text_ar": ""}'::jsonb,
        'N-108 (0904): the sign-in block. Changed only through admin_set_signin_block.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_signin_block ON settings;
DROP TRIGGER IF EXISTS b_settings_signin_block_update ON settings;
DROP TRIGGER IF EXISTS b_settings_signin_block_delete ON settings;
CREATE TRIGGER b_settings_signin_block BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.signin_block') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_signin_block_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.signin_block' OR NEW.key = 'security.signin_block') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_signin_block_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.signin_block') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION signin_block_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.signin_block';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'text_en', CASE WHEN jsonb_typeof(v -> 'text_en') = 'string' THEN left(v ->> 'text_en', 200) ELSE '' END,
    'text_ar', CASE WHEN jsonb_typeof(v -> 'text_ar') = 'string' THEN left(v ->> 'text_ar', 200) ELSE '' END);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('enabled', false, 'text_en', '', 'text_ar', '');
END $$;

CREATE OR REPLACE FUNCTION signin_block_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.signin_block_value();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the sign-in block settings.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.signin_block';
  RETURN jsonb_build_object(
    'enabled', c -> 'enabled',
    'text_en', c -> 'text_en',
    'text_ar', c -> 'text_ar',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.signin_block'),
    'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION signin_block_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.signin_block_value();
END $$;

CREATE OR REPLACE FUNCTION signin_block_refused() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.signin_block_value() ->> 'enabled')::boolean, false) THEN RETURN false; END IF;
  RETURN NOT coalesce(public.app_actor_is_system_admin(), false);
END $$;

CREATE OR REPLACE FUNCTION admin_set_signin_block(p_enabled boolean, p_text_en text, p_text_ar text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before_cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the sign-in block.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(coalesce(p_text_en, '')) > 200 THEN PERFORM public.wfe_err1('/text_en', 'too_long', '200 characters at most.'); END IF;
  IF char_length(coalesce(p_text_ar, '')) > 200 THEN PERFORM public.wfe_err1('/text_ar', 'too_long', '200 characters at most.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.signin_block', '{"enabled": false, "text_en": "", "text_ar": ""}'::jsonb,
          'N-108 (0904): the sign-in block. Changed only through admin_set_signin_block.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.signin_block' FOR UPDATE;
  cur := public.signin_block_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.signin_block_value();
  IF before_cfg = jsonb_build_object('enabled', coalesce(p_enabled, false), 'text_en', coalesce(p_text_en, ''), 'text_ar', coalesce(p_text_ar, '')) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the sign-in block in force.'));
  END IF;
  UPDATE public.settings
     SET value = jsonb_build_object('enabled', coalesce(p_enabled, false), 'text_en', coalesce(p_text_en, ''), 'text_ar', coalesce(p_text_ar, '')),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.signin_block';
  res := public.signin_block_state();
  PERFORM public.log_audit_write('signin_block_update', 'setting', 'security.signin_block',
    before_cfg, public.signin_block_value(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['signin_block_value()', 'signin_block_state()', 'signin_block_public()', 'signin_block_refused()', 'admin_set_signin_block(boolean,text,text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION signin_block_state(), signin_block_public(), signin_block_refused(), admin_set_signin_block(boolean, text, text, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION signin_block_value() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('signin_block_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.signin_block', 'enabled', false,
          'read', 'signin_block_state', 'write', 'admin_set_signin_block', 'audit', jsonb_build_array('signin_block_update')),
        'N-108 (0904): the sign-in block: an explicit audited switch pauses new local sign-ins for everyone except System Admins. Off by default.');
