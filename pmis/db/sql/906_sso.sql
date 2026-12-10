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
--   6. The AuthMethod enum gains 'oidc' and auth_session_create (0014) gains its OIDC proof: a consumed one-time state
--      for the user's email, consumed in the same minute. The 0904 sign-in block pauses SSO sign-ins for everyone except
--      a System Admin too (the read tolerates the setting being absent on a deploy where 0906 lands first).
CREATE TABLE oidc_states (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash  CHAR(64) NOT NULL UNIQUE CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  nonce       TEXT NOT NULL CHECK (char_length(nonce) BETWEEN 16 AND 128),
  return_to   TEXT NOT NULL DEFAULT '/my-work' CHECK (char_length(return_to) <= 512),
  registry_email TEXT NULL CHECK (registry_email IS NULL OR char_length(registry_email) <= 254),
  created_at  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ(6) NOT NULL,
  used_at     TIMESTAMPTZ(6),
  ip          INET,
  mfa_asserted BOOLEAN NOT NULL DEFAULT false
);
COMMENT ON TABLE oidc_states IS 'N-065 (0906): the server-side state of one OIDC sign-in attempt (10 minutes, single use). Only the SHA-256 of the state is stored.';

GRANT SELECT, INSERT, UPDATE, DELETE ON oidc_states TO pmis_identity_owner;
-- Closed to every role but the two door owners. The table belongs to pmis_identity_owner (like the auth_pending family) and is reached
-- only through oidc_state_* and auth_session_create. RLS is ENABLED and FORCED, so the owner role is bound by it too (a bypass by
-- ownership is gone); the one policy below lets exactly the two door-owner roles through, and nobody else has a policy, so every
-- other role (sham_app, pmis_app) sees no row. pmis_reset_owner is the role of the session door and holds SELECT, UPDATE below.
ALTER TABLE oidc_states OWNER TO pmis_identity_owner;
ALTER TABLE oidc_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE oidc_states FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_door_owner ON oidc_states;
CREATE POLICY rls_door_owner ON oidc_states FOR ALL TO pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON oidc_states FROM sham_app, pmis_app;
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
  -- in-DB proof: a signed-in person or the signed job context sso_login (the pre-auth sign-in button read); any other session is refused.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') <> 'sso_login' THEN
    RAISE EXCEPTION 'permission denied: signed sso_login context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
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
  -- grant-gate: pre-auth. Called by the SSO start page before any session exists, so there is no caller to check; it only stores a hashed one-time state with a 10 minute life.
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
  -- grant-gate: pre-auth. Called by the SSO callback before the session exists; it only marks a hashed one-time state used, and a state is bound to a single sign-in.
  UPDATE public.oidc_states SET used_at = clock_timestamp()
   WHERE state_hash = lower(p_state_hash) AND used_at IS NULL AND expires_at > clock_timestamp();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- After the identity token is verified, the callback binds the verified email (and whether the token asserted multi-factor) to the
-- consumed state. The session proof of auth_session_create reads exactly this row. A state that already carries an email (the
-- sign-in form's identifier) must match it; a state is bound once.
CREATE OR REPLACE FUNCTION oidc_state_finish(p_state_hash text, p_email text, p_mfa boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE public.oidc_states SET registry_email = lower(btrim(p_email)), mfa_asserted = coalesce(p_mfa, false)
   WHERE state_hash = lower(p_state_hash) AND used_at IS NOT NULL AND used_at > clock_timestamp() - interval '1 minute'
     AND (registry_email IS NULL OR lower(registry_email) = lower(btrim(p_email))) AND NOT mfa_asserted;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sso_value()', 'sso_state()', 'sso_public()', 'admin_set_sso(boolean,text,text,text,text,text,text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- The one-time state doors touch only oidc_states (RLS on, no policy), so they belong to the table owner.
  FOREACH f IN ARRAY ARRAY['oidc_state_create(text,text,text,text,inet)', 'oidc_state_load(text)', 'oidc_state_consume(text)', 'oidc_state_finish(text,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION sso_state(), sso_public(), admin_set_sso(boolean, text, text, text, text, text, text, text, integer),
      oidc_state_create(text, text, text, text, inet), oidc_state_load(text), oidc_state_consume(text), oidc_state_finish(text, text, boolean) TO pmis_app;
    REVOKE ALL ON FUNCTION sso_value() FROM sham_app, pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('sso_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.sso', 'enabled', false, 'table', 'oidc_states',
          'read', 'sso_state', 'write', 'admin_set_sso', 'audit', jsonb_build_array('sso_update')),
        'N-065 (0906): SSO with OpenID Connect: a second sign-in door the organization opens itself in Settings. Off by default; local sign-in unchanged.');

-- OIDC sign-ins create sessions. The AuthMethod enum gains 'oidc' (the historical value 'm365' stays for the rows that
-- predate this change).
ALTER TYPE "AuthMethod" ADD VALUE IF NOT EXISTS 'oidc';

-- auth_session_create (as last defined in 0402: new-device pass, two-factor, absolute session limit) extends its proof rule with the OIDC method: the proof is a consumed one-time sign-in state
-- for this user's email (the callback consumed it in the same minute). The 0904 sign-in block pauses SSO sign-ins for
-- everyone except a System Admin too; the read tolerates the setting not existing yet (a deploy where 0906 lands first).
CREATE OR REPLACE FUNCTION public.auth_session_create(p_user uuid, p_token_hash text, p_method "AuthMethod", p_csrf text, p_ip inet, p_user_agent text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE sid uuid; two boolean := false; pass_id uuid; pass_via text;
BEGIN
  IF coalesce(public.app_ctx_user()::text, '') <> p_user::text THEN
    RAISE EXCEPTION 'session must be created for the signing-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_csrf IS NULL OR length(p_csrf) < 32 THEN
    RAISE EXCEPTION 'invalid session token' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.deleted_at IS NULL AND NOT u.is_break_glass
                 AND u.status IN ('active', 'pending_assignment')) THEN
    RAISE EXCEPTION 'account may not sign in' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_method = 'local' THEN
    two := EXISTS (SELECT 1 FROM public.user_totp t WHERE t.user_id = p_user AND t.required);
    IF NOT two THEN
      -- 0292: when the new-device step applies, a pass of the last minute is needed (one use). A pass made by a code already carries its own password check.
      IF public.new_device_applies(p_user) THEN
        UPDATE public.auth_device_pass SET used_at = now()
         WHERE id = (SELECT p.id FROM public.auth_device_pass p WHERE p.user_id = p_user AND p.used_at IS NULL AND p.created_at > now() - interval '1 minute'
                      ORDER BY p.created_at DESC LIMIT 1 FOR UPDATE)
        RETURNING id, via INTO pass_id, pass_via;
        IF pass_id IS NULL THEN
          RAISE EXCEPTION 'no recent new-device check' USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
      IF pass_via IS DISTINCT FROM 'code' THEN
        IF NOT EXISTS (SELECT 1 FROM public.local_credentials c WHERE c.user_id = p_user AND c.enabled
                       AND (c.locked_until IS NULL OR c.locked_until <= now())
                       AND c.last_success_at > now() - interval '1 minute') THEN
          RAISE EXCEPTION 'no recent successful sign-in' USING ERRCODE = 'insufficient_privilege';
        END IF;
      ELSE
        IF NOT EXISTS (SELECT 1 FROM public.local_credentials c WHERE c.user_id = p_user AND c.enabled AND (c.locked_until IS NULL OR c.locked_until <= now())) THEN
          RAISE EXCEPTION 'no recent successful sign-in' USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.local_credentials c JOIN public.user_totp t ON t.user_id = c.user_id
                     WHERE c.user_id = p_user AND c.enabled AND (c.locked_until IS NULL OR c.locked_until <= now())
                       AND c.last_success_at > now() - interval '6 minutes'
                       AND t.required AND t.secret_enc IS NOT NULL
                       AND t.last_success_at > now() - interval '1 minute' AND t.last_success_at >= c.last_success_at)
         OR NOT EXISTS (SELECT 1 FROM public.auth_pending p WHERE p.user_id = p_user AND p.used_at > now() - interval '1 minute') THEN
        RAISE EXCEPTION 'no recent successful sign-in with a code' USING ERRCODE = 'insufficient_privilege';
      END IF;
    END IF;
  ELSIF p_method = 'oidc' THEN
    -- The proof of an OIDC sign-in: a consumed one-time state (0906) for the user's email, consumed in the last minute
    -- by the callback (the used_at stamp). The token exchange and the identity-token check happen in the API before it consumes the state.
    IF NOT EXISTS (SELECT 1 FROM public.oidc_states s JOIN public.users u ON lower(u.email) = lower(s.registry_email)
                   WHERE u.id = p_user AND s.used_at IS NOT NULL AND s.used_at > now() - interval '1 minute') THEN
      RAISE EXCEPTION 'no recent successful sign-in' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- S-1 (0908) binds SSO too: while two-factor for System Admins is on, a System Admin signs in with SSO only when the
    -- identity token carried a multi-factor claim (amr), marked by oidc_state_mark_mfa. Tolerates the setting being absent.
    IF coalesce((SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'security.mfa_admins'), false)
       AND coalesce(public.app_user_is_system_admin(p_user), false)
       AND NOT EXISTS (SELECT 1 FROM public.oidc_states s JOIN public.users u ON lower(u.email) = lower(s.registry_email)
                       WHERE u.id = p_user AND s.used_at IS NOT NULL AND s.used_at > now() - interval '1 minute' AND s.mfa_asserted) THEN
      RAISE EXCEPTION 'two-factor required for System Admin' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- The 0904 block pauses SSO sign-ins for everyone except a System Admin too. Tolerates the setting being absent.
    IF coalesce((SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'security.signin_block'), false)
       AND NOT coalesce(public.app_user_is_system_admin(p_user), false) THEN
      RAISE EXCEPTION 'sign-in paused' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF p_method = 'saml' THEN
    -- The proof of a SAML sign-in: an assertion accepted by saml_assertion_seen in the last minute for this user's own IdP and subject
    -- (the signature, audience, request id and replay checks happened in the API before it). A System Admin never signs in by SAML
    -- (local sign-in with its own two-factor stays their door), and the 0904 block pauses SAML sign-ins for everyone.
    IF NOT EXISTS (SELECT 1 FROM public.saml_used_assertions a JOIN public.users u ON u.saml_idp_id = a.idp_id AND u.saml_subject = a.subject
                   WHERE u.id = p_user AND a.seen_at > now() - interval '1 minute') THEN
      RAISE EXCEPTION 'no recent successful sign-in' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF coalesce(public.app_user_is_system_admin(p_user), false) THEN
      RAISE EXCEPTION 'a System Admin account never signs in by SAML' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF coalesce((SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'security.signin_block'), false) THEN
      RAISE EXCEPTION 'sign-in paused' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    -- M365 and break-glass sign-in are not built yet; they extend this function with their own proof.
    RAISE EXCEPTION 'sign-in method % not available', p_method USING ERRCODE = 'feature_not_supported';
  END IF;
  INSERT INTO public.user_sessions (token_hash, user_id, auth_method, csrf_token, expires_at, ip, user_agent, two_factor)
  VALUES (p_token_hash, p_user, p_method, p_csrf, now() + make_interval(hours => public.ops_limit('session.absolute_hours')), p_ip, left(p_user_agent, 400), two)
  RETURNING id INTO sid;
  RETURN sid;
END $function$;

-- First SSO sign-in provisions the account by email (status pending_assignment; a System Admin assigns roles later) only when the
-- API says the email domain is on the allow-list (SSO_ALLOWED_DOMAINS), else it only finds the existing one. Owned by pmis_identity_owner so the users backstop (0009) passes; callable only from the API's
-- SSO callback after a verified identity token. The issuer's subject (sub) is kept in m365_object_id (the historical
-- "external subject" column); a user who already has one keeps it.
CREATE OR REPLACE FUNCTION oidc_user_upsert(p_email text, p_display_name text, p_sub text, p_allow_create boolean DEFAULT false) RETURNS TABLE (user_id uuid, created boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u uuid; existing_sub text;
BEGIN
  IF p_email IS NULL OR btrim(p_email) = '' OR char_length(p_email) > 254 THEN
    RAISE EXCEPTION 'invalid email' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT id, m365_object_id INTO u, existing_sub FROM public.users WHERE lower(email) = lower(btrim(p_email)) AND deleted_at IS NULL;
  IF u IS NOT NULL THEN
    IF existing_sub IS NOT NULL AND btrim(existing_sub) <> '' AND existing_sub <> left(coalesce(p_sub, ''), 200) THEN
      RAISE EXCEPTION 'oidc subject mismatch for existing account' USING ERRCODE = 'insufficient_privilege';
    END IF;
    UPDATE public.users SET m365_object_id = coalesce(m365_object_id, left(coalesce(p_sub, ''), 200)), last_login_at = now(), updated_at = now() WHERE id = u;
    RETURN QUERY SELECT u, false; RETURN;
  END IF;
  IF NOT coalesce(p_allow_create, false) THEN
    RAISE EXCEPTION 'account not provisioned' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.users (email, display_name, m365_object_id, status, updated_at)
  VALUES (lower(btrim(p_email)), left(coalesce(nullif(btrim(coalesce(p_display_name, '')), ''), split_part(lower(btrim(p_email)), '@', 1)), 120), left(coalesce(p_sub, ''), 200), 'pending_assignment', now())
  RETURNING id INTO u;
  RETURN QUERY SELECT u, true;
END $$;
ALTER FUNCTION oidc_user_upsert(text, text, text, boolean) OWNER TO pmis_identity_owner;
REVOKE ALL ON FUNCTION oidc_user_upsert(text, text, text, boolean) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION oidc_user_upsert(text, text, text, boolean) TO pmis_app;
  END IF;
END $$;
