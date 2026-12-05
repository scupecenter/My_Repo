-- 0908: two-factor required for System Admin accounts (S-1 of the security review; part of the security section). A guarded
-- switch, OFF in the database so an upgrade changes nothing; the installer turns it on by default on a fresh install (it
-- asks, and the default answer is yes).
--
-- WHY. A System Admin reaches every setting and every account. A password alone is not enough for that door. The global
-- require_mfa (0143, "off until IT enables MFA") covers every account and stays exactly as it is; this switch covers the
-- System Admin accounts only, so an organization can protect the powerful door first without forcing every user at once.
--
-- WHAT THIS ADDS. A guarded setting security.mfa_admins = {"enabled": false} (like 0904).
--   1. mfa_admins_value(): the sanitised value (a wrong shape reads as off).
--   2. mfa_admins_state(): the admin read (value, version, can_edit, updated_by, updated_at); System Admin only.
--   3. admin_set_mfa_admins(p_enabled, p_reason, p_version): System Admin only, reason of 3+ characters, If-Match,
--      change-only, one audit row mfa_admins_update with before and after. The step-up is enforced by the API
--      (PUT /settings/mfa-admins).
--   4. auth_mfa_required (0143) gains the second condition: a password alone gives no session when the user is an active
--      System Admin and this switch is on (the existing require_mfa and the MFA exemption rules are unchanged; an
--      exemption in force still counts).
-- No table, no permission change. Additive.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT ON settings TO pmis_definer;  -- INSERT and UPDATE on settings were granted to pmis_definer by earlier migrations (0045, 0056, 0075 and others); this migration adds nothing wider

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.mfa_admins', '{"enabled": false}'::jsonb,
        'S-1 (0908): two-factor required for System Admin accounts. Changed only through admin_set_mfa_admins.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_mfa_admins ON settings;
DROP TRIGGER IF EXISTS b_settings_mfa_admins_update ON settings;
DROP TRIGGER IF EXISTS b_settings_mfa_admins_delete ON settings;
CREATE TRIGGER b_settings_mfa_admins BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.mfa_admins') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_mfa_admins_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.mfa_admins' OR NEW.key = 'security.mfa_admins') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_mfa_admins_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.mfa_admins') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION mfa_admins_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.mfa_admins';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object('enabled', coalesce((v ->> 'enabled')::boolean, false));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('enabled', false);
END $$;

CREATE OR REPLACE FUNCTION mfa_admins_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the two-factor policy.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.mfa_admins';
  RETURN jsonb_build_object(
    'enabled', public.mfa_admins_value() -> 'enabled',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.mfa_admins'),
    'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_mfa_admins(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before_cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the two-factor policy.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.mfa_admins', '{"enabled": false}'::jsonb,
          'S-1 (0908): two-factor required for System Admin accounts. Changed only through admin_set_mfa_admins.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.mfa_admins' FOR UPDATE;
  cur := public.mfa_admins_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.mfa_admins_value();
  IF before_cfg = jsonb_build_object('enabled', coalesce(p_enabled, false)) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the two-factor policy in force.'));
  END IF;
  UPDATE public.settings
     SET value = jsonb_build_object('enabled', coalesce(p_enabled, false)),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.mfa_admins';
  res := public.mfa_admins_state();
  PERFORM public.log_audit_write('mfa_admins_update', 'setting', 'security.mfa_admins', before_cfg, public.mfa_admins_value(), btrim(p_reason));
  RETURN res;
END $$;

-- 4. The sign-in check (0143) gains the System Admin condition. require_mfa and the exemption are untouched.
CREATE OR REPLACE FUNCTION auth_mfa_required(p_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_user IS NULL OR public.app_ctx_user() IS DISTINCT FROM p_user THEN
    RAISE EXCEPTION 'mfa check: only for the user of the signed context' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.idm_mfa_exempt_now(p_user) THEN RETURN false; END IF;
  IF coalesce(public.log_setting('require_mfa', 'false'::jsonb) = 'true'::jsonb, false) THEN RETURN true; END IF;
  -- 0908 (S-1): the two-factor policy for System Admin accounts.
  -- Same reading as mfa_admins_value(): a wrong shape or a non-boolean reads as off.
  RETURN coalesce(CASE WHEN jsonb_typeof(public.log_setting('security.mfa_admins', '{}'::jsonb)) = 'object'
                        AND jsonb_typeof(public.log_setting('security.mfa_admins', '{}'::jsonb) -> 'enabled') = 'boolean'
                       THEN (public.log_setting('security.mfa_admins', '{}'::jsonb) ->> 'enabled')::boolean END, false)
     AND coalesce(public.app_user_is_system_admin(p_user), false);
END $$;

-- Lockout guard for the policy above. With the policy on, a System Admin who has no two-factor cannot sign in with the password alone,
-- and nobody can give them an enrolment code from inside (the first admin is alone). This installer-only door puts an account that has
-- two-factor off into "required, not enrolled" with a one-time enrolment code (the same state an admin's issue produces), so the account
-- enrols at its next sign-in. It changes nothing for an account that already has two-factor (use the reset for that). Same installer-only
-- guard as idm_installer_reset_two_factor (a member of pmis_migrator); the code hash is made by the API's own key outside the database.
CREATE OR REPLACE FUNCTION idm_installer_require_two_factor(p_email text, p_code_hash text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE uid uuid; exp timestamptz;
BEGIN
  IF NOT pg_has_role(session_user, 'pmis_migrator', 'member') THEN
    RAISE EXCEPTION 'this is for the installer only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT id INTO uid FROM public.users WHERE email = lower(btrim(p_email)) AND NOT is_break_glass AND deleted_at IS NULL;
  IF uid IS NULL THEN RAISE EXCEPTION 'user not found'; END IF;
  IF public.idm_two_factor_label(uid) <> 'off' THEN RETURN NULL; END IF;
  PERFORM public.idm_need_enrol_code_hash(p_code_hash);
  exp := now() + make_interval(hours => public.idm_enrol_code_hours());
  INSERT INTO public.user_totp (user_id, required, set_at, enrol_code_hash, enrol_code_expires_at)
  VALUES (uid, true, now(), p_code_hash, exp)
  ON CONFLICT (user_id) DO UPDATE SET required = true, set_at = now(), enrol_code_hash = EXCLUDED.enrol_code_hash, enrol_code_expires_at = EXCLUDED.enrol_code_expires_at;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason)
  VALUES ('two_factor_installer_required', 'user', uid::text, jsonb_build_object('two_factor', 'off'),
          jsonb_build_object('two_factor', public.idm_two_factor_label(uid), 'enrol_code', 'issued', 'enrol_code_expires_at', exp), 'installer');
  RETURN exp;
END $$;
ALTER FUNCTION idm_installer_require_two_factor(text, text) OWNER TO pmis_identity_owner;
REVOKE ALL ON FUNCTION idm_installer_require_two_factor(text, text) FROM PUBLIC;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mfa_admins_value()', 'mfa_admins_state()', 'admin_set_mfa_admins(boolean, text, integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mfa_admins_state(), admin_set_mfa_admins(boolean, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION mfa_admins_value() FROM pmis_app;
  END IF;
  -- auth_mfa_required (owner pmis_identity_owner since 0143) reads the switch through log_setting(), which that owner already may call;
  -- no EXECUTE on mfa_admins_value() is granted to it.
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mfa_admins_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.mfa_admins', 'enabled', false,
          'read', 'mfa_admins_state', 'write', 'admin_set_mfa_admins', 'audit', jsonb_build_array('mfa_admins_update')),
        'S-1 (0908): two-factor required for System Admin accounts, off in the database; the installer turns it on by default on a fresh install.');
