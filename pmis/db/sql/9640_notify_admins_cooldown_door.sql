-- 9640_notify_admins_cooldown_door (settings-completeness audit P18, gap #16): the admin door for the guarded key
-- notify_admins.cooldown_minutes (seeded by 0143, default 60 minutes, Q623).
--
-- WHY. The key is guarded since 0143 (settings_guarded_keys): only definer code or the migration role changes it, so no
-- screen and no API could change it — the audit found a guarded key with no admin door and no screen. The cooldown itself
-- works: me_notify_admins reads the key (1 to 1440, else 60) and refuses a second request inside the window.
--
-- WHAT THIS ADDS. Nothing a person can do changes until the API and the screen switch to the doors (contract 0.15.9640).
--   1. notify_admins_cooldown_minutes_state(): the read door for the screen;
--      {cooldown_minutes, updated_at, updated_by, version, can_edit}, like ui_identity_state (0130).
--   2. admin_set_notify_admins_cooldown_minutes(p_minutes, p_reason, p_version): the write door. System Admin
--      or a delegate of `settings` edit for ALL regions (the window applies to everyone), a reason of 3+
--      characters, the version (If-Match, precondition_failed), one audit row with before and after. The step-up
--      is enforced by the API, like the 9776 doors.
--   3. The seed row is left exactly as 0143 wrote it (default 60); the door only ensures the row exists.
--
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC; the
-- new functions are owned by pmis_definer. pmis_app gets the state function and the door only.
-- Mirror: db/sql/9640_notify_admins_cooldown_door.sql (kept byte-identical to prisma/migrations/9640_notify_admins_cooldown_door/migration.sql).

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The setting (change only through the door)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO settings (key, value, description, updated_at)
VALUES ('notify_admins.cooldown_minutes', '60'::jsonb,
        'Q623: minutes between two "notify the System Admins" requests of one user (1 to 1440).', now())
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The read door (any signed-in user; it drives the screen)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION notify_admins_cooldown_minutes_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb; m integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'notify_admins.cooldown_minutes';
  -- the same read me_notify_admins enforces: a number from 1 to 1440, else the 60-minute default
  v := coalesce(s.value, '60'::jsonb);
  m := CASE WHEN jsonb_typeof(v) = 'number' AND (v #>> '{}')::numeric BETWEEN 1 AND 1440 THEN (v #>> '{}')::numeric::int ELSE 60 END;
  RETURN jsonb_build_object(
    'cooldown_minutes', m,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('notify_admins.cooldown_minutes'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The write door
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_set_notify_admins_cooldown_minutes(p_minutes integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- System Admin, or a delegate of settings edit for all regions (the window applies to everyone)
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_minutes IS NULL THEN PERFORM public.wfe_err1('/cooldown_minutes', 'required', 'Say how many minutes pass between two requests to the System Admins.'); END IF;
  IF p_minutes < 1 OR p_minutes > 1440 THEN
    PERFORM public.wfe_err1('/cooldown_minutes', 'invalid', 'The cooldown must be between 1 and 1440 minutes.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('notify_admins.cooldown_minutes', '60'::jsonb,
          'Q623: minutes between two "notify the System Admins" requests of one user (1 to 1440).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notify_admins.cooldown_minutes' FOR UPDATE;
  cur := public.notify_admins_cooldown_minutes_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'cooldown_minutes')::integer = p_minutes THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the cooldown.'));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_minutes),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'notify_admins.cooldown_minutes';
  res := public.notify_admins_cooldown_minutes_state();
  PERFORM public.log_audit_write('notify_admins_cooldown_minutes_update', 'setting', 'notify_admins.cooldown_minutes',
    jsonb_build_object('cooldown_minutes', cur -> 'cooldown_minutes'),
    jsonb_build_object('cooldown_minutes', res -> 'cooldown_minutes'), btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Ownership and grants: definer-owned, EXECUTE off PUBLIC, pmis_app gets the state function and the door only
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notify_admins_cooldown_minutes_state()', 'admin_set_notify_admins_cooldown_minutes(integer,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notify_admins_cooldown_minutes_state(), admin_set_notify_admins_cooldown_minutes(integer, text, integer) TO pmis_app;
  END IF;
END $$;
