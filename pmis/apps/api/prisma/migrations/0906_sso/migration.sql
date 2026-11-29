-- 0906: SSO sign-in with OpenID Connect (N-065; part of the security section). Optional, off by default; the local sign-in is
-- unchanged and stays the fallback.
--
-- WHY. An organization signs its people in with its own identity provider (Entra ID or any OIDC issuer). The workspace keeps
-- its local sign-in exactly as it is; SSO is a second door the organization opens itself in Settings, and closes the same way.
--
-- WHAT THIS ADDS.
--   1. A guarded setting security.sso = {"enabled": false, "issuer_url": "", "client_id": "", "client_secret_enc": "",
--      "scopes": "openid profile email", "button_en": "", "button_ar": ""} (like 0904). The client secret never leaves the API
--      process in clear: the setting holds the AES-256-GCM envelope (TOTP_ENC_KEY) and the reads show only has_secret.
--   2. sso_value(): the sanitised value. sso_state(): the admin read (no secret; has_secret instead), System Admin only.
--      sso_public(): what the sign-in page shows before anyone signs in: enabled and the two button texts. Nothing else.
--   3. admin_set_sso(...): System Admin only, reason of 3+ characters, If-Match, change-only, one audit row sso_update with
--      before and after (the secret as a has_secret flag, never the envelope). Turning it on needs an https issuer URL and a
--      client id (422 otherwise). The step-up is enforced by the API (PUT /settings/sso).
--   4. oidc_states: the server-side state of one sign-in attempt (like auth_pending): only the SHA-256 of the state, the nonce,
--      the validated return_to, the registry email the identifier resolved to (kept server-side only, ADR 0002 §9b), 10 minutes,
--      single use. It cannot create a session by itself.
--   5. oidc_state_create / oidc_state_load / oidc_state_consume, the only doors, following the auth_pending pattern.
CREATE TABLE oidc_states (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash  CHAR(64) NOT NULL UNIQUE CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  nonce       TEXT NOT NULL CHECK (char_length(nonce) BETWEEN 16 AND 128),
  return_to   TEXT NOT NULL DEFAULT '/my-work' CHECK (char_length(return_to) <= 512),
  registry_email TEXT NULL CHECK (registry_email IS NULL OR char_length(registry_email) <= 254),
  created_at  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ(6) NOT NULL,
  used_at     TIMESTAMPTZ(6),
  ip          INET
);
COMMENT ON TABLE oidc_states IS 'N-065 (0906): the server-side state of one OIDC sign-in attempt (10 minutes, single use). Only the SHA-256 of the state is stored.';

GRANT SELECT, INSERT, UPDATE, DELETE ON oidc_states TO pmis_identity_owner;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON oidc_states FROM pmis_app;
  END IF;
END $$;

-- Data reset coverage: a sign-in attempt is identity data that expires by itself (KEEP, with auth_pending). data_reset_plan()
-- is an accumulating function: patch the stored text idempotently (0361 pattern), never redefine it from an old base.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''oidc_states''' IN def) = 0 THEN
    IF position('''auth_pending''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''auth_pending''', '''auth_pending'', ''oidc_states''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.oidc_states TO pmis_reset_owner;

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.sso', '{"enabled": false, "issuer_url": "", "client_id": "", "client_secret_enc": "", "scopes": "openid profile email", "button_en": "", "button_ar": ""}'::jsonb,
        'N-065 (0906): SSO with OpenID Connect. Changed only through admin_set_sso.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_sso ON settings;
DROP TRIGGER IF EXISTS b_settings_sso_update ON settings;
DROP TRIGGER IF EXISTS b_settings_sso_delete ON settings;
CREATE TRIGGER b_settings_sso BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.sso') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_sso_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.sso' OR NEW.key = 'security.sso') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_sso_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.sso') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION sso_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.sso';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'issuer_url', CASE WHEN jsonb_typeof(v -> 'issuer_url') = 'string' THEN left(v ->> 'issuer_url', 300) ELSE '' END,
    'client_id', CASE WHEN jsonb_typeof(v -> 'client_id') = 'string' THEN left(v ->> 'client_id', 200) ELSE '' END,
    'client_secret_enc', CASE WHEN jsonb_typeof(v -> 'client_secret_enc') = 'string' THEN left(v ->> 'client_secret_enc', 4000) ELSE '' END,
    'scopes', CASE WHEN jsonb_typeof(v -> 'scopes') = 'string' AND char_length(v ->> 'scopes') BETWEEN 1 AND 200 THEN v ->> 'scopes' ELSE 'openid profile email' END,
    'button_en', CASE WHEN jsonb_typeof(v -> 'button_en') = 'string' THEN left(v ->> 'button_en', 80) ELSE '' END,
    'button_ar', CASE WHEN jsonb_typeof(v -> 'button_ar') = 'string' THEN left(v ->> 'button_ar', 80) ELSE '' END);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('enabled', false, 'issuer_url', '', 'client_id', '', 'client_secret_enc', '', 'scopes', 'openid profile email', 'button_en', '', 'button_ar', '');
END $$;

CREATE OR REPLACE FUNCTION sso_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.sso_value();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the SSO settings.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.sso';
  RETURN jsonb_build_object(
    'enabled', c -> 'enabled', 'issuer_url', c -> 'issuer_url', 'client_id', c -> 'client_id',
    'has_secret', coalesce(c ->> 'client_secret_enc', '') <> '',
    'scopes', c -> 'scopes', 'button_en', c -> 'button_en', 'button_ar', c -> 'button_ar',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.sso'),
    'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION sso_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.sso_value();
BEGIN
  RETURN jsonb_build_object('enabled', c -> 'enabled', 'button_en', c -> 'button_en', 'button_ar', c -> 'button_ar');
END $$;

CREATE OR REPLACE FUNCTION admin_set_sso(p_enabled boolean, p_issuer_url text, p_client_id text, p_client_secret_enc text, p_scopes text, p_button_en text, p_button_ar text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before_cfg jsonb; new_secret text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the SSO settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_enabled, false) AND (char_length(btrim(coalesce(p_issuer_url, ''))) = 0 OR btrim(p_issuer_url) NOT LIKE 'https://%') THEN
    PERFORM public.wfe_err1('/issuer_url', 'invalid', 'Turning SSO on needs the issuer URL, starting with https://.');
  END IF;
  IF coalesce(p_enabled, false) AND char_length(btrim(coalesce(p_client_id, ''))) = 0 THEN
    PERFORM public.wfe_err1('/client_id', 'required', 'Turning SSO on needs the client id.');
  END IF;
  IF char_length(coalesce(p_issuer_url, '')) > 300 THEN PERFORM public.wfe_err1('/issuer_url', 'too_long', '300 characters at most.'); END IF;
  IF char_length(coalesce(p_client_id, '')) > 200 THEN PERFORM public.wfe_err1('/client_id', 'too_long', '200 characters at most.'); END IF;
  IF char_length(coalesce(p_client_secret_enc, '')) > 4000 THEN PERFORM public.wfe_err1('/client_secret', 'too_long', 'The secret is too long.'); END IF;
  IF char_length(coalesce(p_scopes, '')) > 200 THEN PERFORM public.wfe_err1('/scopes', 'too_long', '200 characters at most.'); END IF;
  IF char_length(coalesce(p_button_en, '')) > 80 THEN PERFORM public.wfe_err1('/button_en', 'too_long', '80 characters at most.'); END IF;
  IF char_length(coalesce(p_button_ar, '')) > 80 THEN PERFORM public.wfe_err1('/button_ar', 'too_long', '80 characters at most.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.sso', '{"enabled": false, "issuer_url": "", "client_id": "", "client_secret_enc": "", "scopes": "openid profile email", "button_en": "", "button_ar": ""}'::jsonb,
          'N-065 (0906): SSO with OpenID Connect. Changed only through admin_set_sso.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.sso' FOR UPDATE;
  cur := public.sso_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.sso_value();
  new_secret := CASE WHEN coalesce(p_client_secret_enc, '') = '' THEN before_cfg ->> 'client_secret_enc' ELSE p_client_secret_enc END;
  IF before_cfg = jsonb_build_object('enabled', coalesce(p_enabled, false), 'issuer_url', btrim(coalesce(p_issuer_url, '')), 'client_id', btrim(coalesce(p_client_id, '')),
                                     'client_secret_enc', new_secret, 'scopes', coalesce(nullif(btrim(p_scopes), ''), 'openid profile email'),
                                     'button_en', coalesce(p_button_en, ''), 'button_ar', coalesce(p_button_ar, '')) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the SSO configuration in force.'));
  END IF;
  UPDATE public.settings
     SET value = jsonb_build_object('enabled', coalesce(p_enabled, false), 'issuer_url', btrim(coalesce(p_issuer_url, '')), 'client_id', btrim(coalesce(p_client_id, '')),
                                    'client_secret_enc', new_secret, 'scopes', coalesce(nullif(btrim(p_scopes), ''), 'openid profile email'),
                                    'button_en', coalesce(p_button_en, ''), 'button_ar', coalesce(p_button_ar, '')),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.sso';
  res := public.sso_state();
  PERFORM public.log_audit_write('sso_update', 'setting', 'security.sso',
    before_cfg - 'client_secret_enc' || jsonb_build_object('has_secret', coalesce(before_cfg ->> 'client_secret_enc', '') <> ''),
    public.sso_value() - 'client_secret_enc' || jsonb_build_object('has_secret', coalesce(public.sso_value() ->> 'client_secret_enc', '') <> ''),
    btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION oidc_state_create(p_state_hash text, p_nonce text, p_return_to text, p_registry_email text, p_ip inet) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE until timestamptz := clock_timestamp() + interval '10 minutes';
BEGIN
  DELETE FROM public.oidc_states WHERE expires_at < clock_timestamp() OR used_at IS NOT NULL;
  INSERT INTO public.oidc_states (state_hash, nonce, return_to, registry_email, expires_at, ip)
  VALUES (lower(p_state_hash), p_nonce, coalesce(nullif(p_return_to, ''), '/my-work'), nullif(p_registry_email, ''), until, p_ip);
  RETURN until;
END $$;

CREATE OR REPLACE FUNCTION oidc_state_load(p_state_hash text) RETURNS TABLE (nonce text, return_to text, registry_email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY SELECT s.nonce, s.return_to, s.registry_email FROM public.oidc_states s
   WHERE s.state_hash = lower(p_state_hash) AND s.used_at IS NULL AND s.expires_at > clock_timestamp();
END $$;

CREATE OR REPLACE FUNCTION oidc_state_consume(p_state_hash text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE public.oidc_states SET used_at = clock_timestamp()
   WHERE state_hash = lower(p_state_hash) AND used_at IS NULL AND expires_at > clock_timestamp();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sso_value()', 'sso_state()', 'sso_public()', 'admin_set_sso(boolean,text,text,text,text,text,text,text,integer)',
                           'oidc_state_create(text,text,text,text,inet)', 'oidc_state_load(text)', 'oidc_state_consume(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION sso_state(), sso_public(), admin_set_sso(boolean, text, text, text, text, text, text, text, integer),
      oidc_state_create(text, text, text, text, inet), oidc_state_load(text), oidc_state_consume(text) TO pmis_app;
    REVOKE ALL ON FUNCTION sso_value() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('sso_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.sso', 'enabled', false, 'table', 'oidc_states',
          'read', 'sso_state', 'write', 'admin_set_sso', 'audit', jsonb_build_array('sso_update')),
        'N-065 (0906): SSO with OpenID Connect: a second sign-in door the organization opens itself in Settings. Off by default; local sign-in unchanged.');
