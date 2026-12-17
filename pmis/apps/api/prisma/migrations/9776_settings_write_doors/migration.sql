-- 9776_settings_write_doors (security wave): write doors for the two unguarded settings keys
-- email_change.verify_hours (0058) and integrations.gate_passed_enabled (8108).
--
-- WHY. Both keys sat under the blanket table grants of the application roles: any statement the app roles could
-- run wrote them directly, with no right check, no reason and no audit row. Every other sensitive setting changes
-- only through an audited door (the guarded keys of 0072).
--
-- WHAT THIS CHANGES. Nothing a person can do changes; the API switches to the doors in its own change.
--   1. Both keys become guarded keys (settings_guarded_keys): they change only through the doors below.
--   2. email_change_verify_hours_state() and integrations_gate_passed_state(): the read doors for the screens;
--      {value, updated_at, updated_by, version, can_edit}, like ui_identity_state (0130).
--   3. admin_set_email_change_verify_hours(p_hours, p_reason, p_version) and
--      admin_set_integrations_gate_passed_enabled(p_enabled, p_reason, p_version): the write doors. System Admin
--      or a delegate of `settings` edit for ALL regions (the rule of the side menu layout, 0081), a reason of 3+
--      characters, the version (If-Match, precondition_failed), one audit row with before and after. The step-up
--      is enforced by the API, like the structural freeze.
--   4. settings is closed like settings_scoped (9152): row-level security is enabled and forced; the application
--      roles keep their reads (rls_select) and lose every direct write (the REVOKE below, mirrored in
--      app_grants.sql). The owner roles are BYPASSRLS; the migration role writes through rls_seed_write.
--
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC; the
-- new functions are owned by pmis_definer. pmis_app gets the state functions and the doors only.
-- Mirror: db/sql/9776_settings_write_doors.sql (kept identical to prisma/migrations/9776_settings_write_doors/migration.sql).

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The settings (change only through the doors)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO settings (key, value, description, updated_at)
VALUES ('email_change.verify_hours', '24'::jsonb,
        'Hours an email-change verification code stays valid, 1 to 168, 24 when absent (0058). Changed only through admin_set_email_change_verify_hours.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('integrations.gate_passed_enabled', 'false'::jsonb,
        'Emit the gate_passed outbound event when a site gate first opens. Off by default; outbound sending must also be on. Changed only through admin_set_integrations_gate_passed_enabled.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_email_verify_hours ON settings;
DROP TRIGGER IF EXISTS b_settings_email_verify_hours_update ON settings;
DROP TRIGGER IF EXISTS b_settings_email_verify_hours_delete ON settings;
CREATE TRIGGER b_settings_email_verify_hours BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'email_change.verify_hours') EXECUTE FUNCTION settings_guarded_keys();
-- an UPDATE is guarded on the old and the new key, so the row cannot be renamed away (security review 2026-11-05)
CREATE TRIGGER b_settings_email_verify_hours_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'email_change.verify_hours' OR NEW.key = 'email_change.verify_hours') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_email_verify_hours_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'email_change.verify_hours') EXECUTE FUNCTION settings_guarded_keys();

DROP TRIGGER IF EXISTS b_settings_gate_passed ON settings;
DROP TRIGGER IF EXISTS b_settings_gate_passed_update ON settings;
DROP TRIGGER IF EXISTS b_settings_gate_passed_delete ON settings;
CREATE TRIGGER b_settings_gate_passed BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'integrations.gate_passed_enabled') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gate_passed_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'integrations.gate_passed_enabled' OR NEW.key = 'integrations.gate_passed_enabled') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_gate_passed_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'integrations.gate_passed_enabled') EXECUTE FUNCTION settings_guarded_keys();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The read doors (any signed-in user; they drive the screens)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION email_change_verify_hours_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'email_change.verify_hours';
  RETURN jsonb_build_object(
    'verify_hours', public.idm_email_verify_hours(),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('email_change.verify_hours'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION integrations_gate_passed_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.gate_passed_enabled';
  v := coalesce(CASE WHEN jsonb_typeof(s.value) = 'boolean' THEN (s.value #>> '{}')::boolean END, false);
  RETURN jsonb_build_object(
    'enabled', v,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('integrations.gate_passed_enabled'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The write doors
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_set_email_change_verify_hours(p_hours integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- System Admin, or a delegate of settings edit for all regions (the window applies to everyone)
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_hours IS NULL THEN PERFORM public.wfe_err1('/verify_hours', 'required', 'Say after how many hours an unverified email change lapses.'); END IF;
  IF p_hours < 1 OR p_hours > 168 THEN
    PERFORM public.wfe_err1('/verify_hours', 'invalid', 'The verification window must be between 1 and 168 hours.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('email_change.verify_hours', '24'::jsonb,
          'Hours an email-change verification code stays valid, 1 to 168, 24 when absent (0058). Changed only through admin_set_email_change_verify_hours.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'email_change.verify_hours' FOR UPDATE;
  cur := public.email_change_verify_hours_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'verify_hours')::integer = p_hours THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the verification window.'));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_hours),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'email_change.verify_hours';
  res := public.email_change_verify_hours_state();
  PERFORM public.log_audit_write('email_change_verify_hours_update', 'setting', 'email_change.verify_hours',
    jsonb_build_object('verify_hours', cur -> 'verify_hours'),
    jsonb_build_object('verify_hours', res -> 'verify_hours'), btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION admin_set_integrations_gate_passed_enabled(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- System Admin, or a delegate of settings edit for all regions (the event goes to every subscriber)
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the gate_passed outbound event is emitted.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.gate_passed_enabled', 'false'::jsonb,
          'Emit the gate_passed outbound event when a site gate first opens. Off by default; outbound sending must also be on. Changed only through admin_set_integrations_gate_passed_enabled.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.gate_passed_enabled' FOR UPDATE;
  cur := public.integrations_gate_passed_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the gate_passed switch.'));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_enabled),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.gate_passed_enabled';
  res := public.integrations_gate_passed_state();
  PERFORM public.log_audit_write('integrations_gate_passed_enabled_update', 'setting', 'integrations.gate_passed_enabled',
    jsonb_build_object('enabled', cur -> 'enabled'),
    jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. settings closed like settings_scoped (9152): RLS on and forced, the application roles lose direct writes
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_select ON public.settings;
CREATE POLICY rls_select ON public.settings FOR SELECT USING (true);

DROP POLICY IF EXISTS rls_seed_write ON public.settings;
CREATE POLICY rls_seed_write ON public.settings FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.settings FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.settings FROM sham_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Ownership and grants: definer-owned, EXECUTE off PUBLIC, pmis_app gets the state functions and the doors only
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['email_change_verify_hours_state()', 'integrations_gate_passed_state()', 'admin_set_email_change_verify_hours(integer,text,integer)', 'admin_set_integrations_gate_passed_enabled(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION email_change_verify_hours_state(), integrations_gate_passed_state(), admin_set_email_change_verify_hours(integer, text, integer), admin_set_integrations_gate_passed_enabled(boolean, text, integer) TO pmis_app;
  END IF;
END $$;
