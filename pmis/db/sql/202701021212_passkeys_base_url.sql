-- 202701021212_passkeys_base_url: the public address of the workspace as a setting, so passkeys can be turned on without a server change.
-- Mirror: db/sql/202701021212_passkeys_base_url.sql (kept identical to prisma/migrations/202701021212_passkeys_base_url/migration.sql).
--
-- WHY. Passkeys (0294) refuse to turn on (409) unless the server environment sets APP_BASE_URL (https), and the setting page has nowhere to enter
-- the address: an admin who cannot touch the server cannot use passkeys at all. The settings-completeness audit (P11) found the toggle exists but
-- enabling is refused without the env var.
--
-- WHAT THIS ADDS.
--   1. The setting security.passkeys gains "base_url" (null = not set): {"enabled": false, "base_url": null}. Off by default, unchanged: passkeys
--      stay off until a System Admin turns them on, and turning them on still needs a usable address (the stored setting first, APP_BASE_URL second).
--   2. passkey_cfg() returns the stored address too (sanitised: anything that is not a usable https address, or http for localhost, reads as null).
--   3. passkey_base_url(): the stored address (or null) for the API, including the pending two-step sign-in, which has no signed-in actor yet.
--      It returns only the workspace's own public address, never a secret.
--   4. admin_set_passkeys gains a fourth argument (p_base_url): an address is validated (https, or http for localhost/127.0.0.1; no user, password,
--      query or fragment; at most 253 characters; a trailing slash is dropped) and stored; null (or blank) clears it back to the server env. The
--      three-argument form stays and keeps the stored address, so every existing caller is unchanged. A save that changes neither the switch nor
--      the address is refused, as before. Every change is audited (passkeys_update, before and after).
--   5. passkey_test_audit(): the live test-connection result is recorded in the audit log (ok, reason, the tested
--      public address, HTTP status, discovery state, detail; never a secret). The door repeats the settings-edit
--      check in the database, so a view-only delegate can neither run the probe through the API nor record one.
--      The probe itself is pinned to the checked public addresses with a capped body, and a localhost address
--      is refused in production (API side, passkeys.service).
--   6. admin_delete_passkeys(): the whole setting deleted (the row itself, switch and stored address together),
--      System Admin, reason and If-Match, audited passkeys_delete with the value before. The setting then reads
--      as never set (off, no stored address, updated_at null) and the deleted address does not come back; only a
--      fresh explicit save through admin_set_passkeys creates the row again. Deleting when nothing is set is
--      refused (invalid_transition). Registered passkeys are rows of their own and are kept, as when turning off.
--   7. No table, no trigger, no permission key, no role change. The guarded-key triggers of 0294 already cover the key; the guard checks the admin
--      path only, never the value shape (0072). No data-reset change: no new table, and the setting row is already covered by the reset of the
--      settings table. The mail links keep reading APP_BASE_URL from the server environment only: this setting feeds the passkey relying party alone.
--
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE, DELETE ON settings TO pmis_definer;

-- The stored address, when the row has none yet (0294 seeded {"enabled": false}).
UPDATE public.settings SET value = value || '{"base_url": null}'::jsonb
 WHERE key = 'security.passkeys' AND NOT (value ? 'base_url');

-- True when the text is a usable base URL: https, or http for localhost only; no user, password, query or fragment; at most 253 characters.
-- The port, when present, is 1 to 65535. The API normalises (lowercase scheme and host, trailing slash dropped) before it writes, so a direct
-- SQL caller must send the address already normalised.
CREATE OR REPLACE FUNCTION passkey_base_url_valid(p_url text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_url IS NOT NULL AND char_length(p_url) BETWEEN 1 AND 253 AND (
    p_url ~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?(/[^[:space:]?#]*)?$'
    OR p_url ~ '^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?(/[^[:space:]?#]*)?$')
    AND (substring(p_url from '://[^/:]+:([0-9]+)') IS NULL
      OR substring(p_url from '://[^/:]+:([0-9]+)')::integer BETWEEN 1 AND 65535);
$$;

-- The setting, sanitised (anything that is not a boolean true reads as off; anything that is not a usable address reads as no address).
CREATE OR REPLACE FUNCTION passkey_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; en boolean := false; bu text := NULL;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.passkeys';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object' THEN
    IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN en := (v ->> 'enabled')::boolean; END IF;
    IF jsonb_typeof(v -> 'base_url') = 'string' AND public.passkey_base_url_valid(v ->> 'base_url') THEN bu := v ->> 'base_url'; END IF;
  END IF;
  RETURN jsonb_build_object('enabled', en, 'base_url', bu);
END $$;

-- The stored address (or null) for the API. No actor check: the value is the workspace's own public address, and the pending two-step sign-in
-- that needs it has no signed-in actor yet; the doors that use it (register, sign-in) guard the user themselves.
CREATE OR REPLACE FUNCTION passkey_base_url() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.passkey_cfg() ->> 'base_url';
$$;

CREATE OR REPLACE FUNCTION passkey_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.passkey_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.passkeys';
  RETURN jsonb_build_object('enabled', c -> 'enabled',
    'base_url', c -> 'base_url',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', CASE WHEN coalesce(public.app_actor_is_system_admin(), false) THEN coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb) ELSE 'null'::jsonb END,
    'version', public.settings_etag('security.passkeys'), 'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_passkeys(p_enabled boolean, p_reason text, p_version integer, p_base_url text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; v_base text := NULL;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes passkeys.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether passkeys are on.'); END IF;
  IF p_base_url IS NOT NULL AND btrim(p_base_url) <> '' THEN
    v_base := regexp_replace(btrim(p_base_url), '/+$', '');
    IF v_base = '' OR NOT public.passkey_base_url_valid(v_base) THEN
      PERFORM public.wfe_err1('/base_url', 'invalid', 'Enter the public address of the workspace starting with https:// (http only for localhost).');
    END IF;
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.passkeys', '{"enabled": false, "base_url": null}'::jsonb, 'Passkeys as an alternative second step (0294): off by default. Changed only through admin_set_passkeys.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.passkeys' FOR UPDATE;
  cur := public.passkey_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'base_url') IS NOT DISTINCT FROM v_base THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the passkey setting in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'base_url', v_base), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'security.passkeys';
  res := public.passkey_state();
  PERFORM public.log_audit_write('passkeys_update', 'setting', 'security.passkeys',
    jsonb_build_object('enabled', cur -> 'enabled', 'base_url', cur -> 'base_url'),
    jsonb_build_object('enabled', res -> 'enabled', 'base_url', res -> 'base_url'), btrim(p_reason));
  RETURN res;
END $$;

-- The three-argument form stays: it keeps the stored address, so every existing caller is unchanged. Neither the third nor the fourth
-- argument of the four-argument form has a default (PostgreSQL refuses a default before a non-default), so a three-argument call
-- (even with an untyped NULL version) resolves to the wrapper alone and is never ambiguous.
CREATE OR REPLACE FUNCTION admin_set_passkeys(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.admin_set_passkeys(p_enabled, p_reason, p_version, public.passkey_cfg() ->> 'base_url');
END $$;

-- Test-connection audit: every admin test result is recorded (ok, reason, tested address, status, discovery, detail; never a secret).
CREATE OR REPLACE FUNCTION passkey_test_audit(p_ok boolean, p_reason text, p_base_url text, p_http_status integer,
                                              p_webauthn_discovery text, p_detail text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL OR NOT coalesce(public.app_actor_is_admin('settings', 'edit'), false) THEN
    RAISE EXCEPTION 'permission denied: only a settings editor records a passkey test' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.log_audit_write('passkeys_test_connection', 'setting', 'security.passkeys', NULL,
    jsonb_build_object('ok', coalesce(p_ok, false), 'reason', left(coalesce(p_reason, ''), 40),
                       'base_url', left(p_base_url, 253), 'http_status', p_http_status,
                       'webauthn_discovery', left(coalesce(p_webauthn_discovery, ''), 20),
                       'detail', left(coalesce(p_detail, ''), 500), 'checked_at', now()),
    'Passkey test connection from Settings.');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Whole-setting delete: the row itself goes (switch and stored address together), so nothing deleted can
-- resurrect; the setting reads as never set afterwards. System Admin only, reason, If-Match, audited.
CREATE OR REPLACE FUNCTION admin_delete_passkeys(p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes passkeys.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'security.passkeys' FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The passkey setting is already deleted.'));
  END IF;
  cur := public.passkey_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  DELETE FROM public.settings WHERE key = 'security.passkeys';
  PERFORM public.log_audit_write('passkeys_delete', 'setting', 'security.passkeys',
    jsonb_build_object('enabled', cur -> 'enabled', 'base_url', cur -> 'base_url'), NULL, btrim(p_reason));
  RETURN public.passkey_state();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['passkey_base_url_valid(text)', 'passkey_cfg()', 'passkey_base_url()', 'passkey_state()',
                           'admin_set_passkeys(boolean,text,integer,text)', 'admin_set_passkeys(boolean,text,integer)', 'admin_delete_passkeys(text,integer)',
                           'passkey_test_audit(boolean,text,text,integer,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION passkey_base_url() TO pmis_identity_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION passkey_state(), admin_set_passkeys(boolean, text, integer, text), admin_set_passkeys(boolean, text, integer),
      admin_delete_passkeys(text, integer),
      passkey_base_url(), passkey_test_audit(boolean, text, text, integer, text, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('passkeys_base_url_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.passkeys', 'base_url', jsonb_build_object('stored', 'passkey_base_url', 'fallback', 'APP_BASE_URL', 'default', 'null'),
          'read', 'passkey_state', 'write', 'admin_set_passkeys', 'delete', 'admin_delete_passkeys', 'audit', jsonb_build_array('passkeys_update', 'passkeys_test_connection', 'passkeys_delete')),
        'Passkeys: the public address of the workspace is a setting now (migration 9634), stored in security.passkeys; the relying party reads the stored address first and APP_BASE_URL second. Off by default.');
