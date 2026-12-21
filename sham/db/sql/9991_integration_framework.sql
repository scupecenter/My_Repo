-- 9991_integration_framework: the generic Connect framework every external
-- program sits on — one encrypted secret vault with key rotation, one OAuth
-- 2.0 (authorization code + PKCE) engine, and one connection test.
-- Mirror: apps/api/prisma/migrations/9991_integration_framework/migration.sql (kept identical).
-- Renumbered from 9981 (keeper: ai_key_clear_test_audit, #4057).
--
-- Admin activation only: a connection row exists only after a System Admin
-- saves it in Settings (data entry + enable), it is OFF by default, and no
-- read ever returns a secret or token — only whether one is stored, its key
-- id, rotation/expiry/test state. Secrets and OAuth tokens are stored only
-- as the API's vault envelope (AES-256-GCM, connection key as authenticated
-- data, master key ring FILE_ENC_KEY + FILE_ENC_OLD_KEYS while rotating).
-- OAuth state is single-use, hashed at rest and expires in 10 minutes.
-- All writes go through the audited doors below; tables are closed to the
-- app role by grants AND forced RLS and guarded against direct writes
-- (4296/9619 pattern). Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.intfw_connections (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key               text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z0-9_-]{1,60}$'),
  provider          text NOT NULL CHECK (char_length(btrim(provider)) BETWEEN 1 AND 80),
  display_name      text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 200),
  enabled           boolean NOT NULL DEFAULT false,
  auth_type         text NOT NULL DEFAULT 'api_key' CHECK (auth_type IN ('api_key', 'oauth2', 'webhook', 'none')),
  config            jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object'),
  secret_enc        text,
  secret_key_id     text,
  secret_rotated_at timestamptz,
  oauth_access_enc  text,
  oauth_refresh_enc text,
  oauth_expires_at  timestamptz,
  oauth_scope       text,
  oauth_connected_at timestamptz,
  last_test_status  text CHECK (last_test_status IN ('ok', 'auth_failed', 'expired', 'unreachable', 'provider_error', 'not_configured')),
  last_test_at      timestamptz,
  last_test_detail  text,
  version           integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by        uuid REFERENCES public.users (id),
  updated_by        uuid REFERENCES public.users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.intfw_oauth_states (
  state_hash        text PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  connection_id     uuid NOT NULL REFERENCES public.intfw_connections (id) ON DELETE CASCADE,
  code_verifier_enc text NOT NULL,
  redirect_uri      text NOT NULL CHECK (redirect_uri ~ '^https://'),
  created_by        uuid REFERENCES public.users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  consumed_at       timestamptz
);
CREATE INDEX IF NOT EXISTS intfw_oauth_states_connection_idx ON public.intfw_oauth_states (connection_id, created_at DESC);
CREATE TABLE IF NOT EXISTS public.intfw_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES public.intfw_connections (id) ON DELETE CASCADE,
  event_type    text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 80),
  status        text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'ok', 'failed')),
  detail        jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS intfw_events_connection_idx ON public.intfw_events (connection_id, created_at DESC);

-- Guard + closed grants + forced RLS (4296 ext_guarded / 9619 pattern).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['intfw_connections', 'intfw_oauth_states', 'intfw_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
END $$;

-- Trigger: every enable/disable, secret rotation, OAuth connect and test
-- outcome lands in intfw_events, so connectors and the committee bridge can
-- subscribe to one event stream; updated_at/version move on every write.
CREATE OR REPLACE FUNCTION public.intfw_connection_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  IF NEW.enabled IS DISTINCT FROM OLD.enabled THEN
    INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
    VALUES (NEW.id, CASE WHEN NEW.enabled THEN 'connection_enabled' ELSE 'connection_disabled' END, 'recorded',
            jsonb_build_object('key', NEW.key, 'provider', NEW.provider));
  END IF;
  IF NEW.secret_rotated_at IS DISTINCT FROM OLD.secret_rotated_at AND NEW.secret_rotated_at IS NOT NULL THEN
    INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
    VALUES (NEW.id, 'secret_rotated', 'recorded',
            jsonb_build_object('key', NEW.key, 'secret_key_id', NEW.secret_key_id));
  END IF;
  IF (OLD.secret_enc IS NOT NULL AND NEW.secret_enc IS NULL)
     OR (OLD.oauth_access_enc IS NOT NULL AND NEW.oauth_access_enc IS NULL)
     OR (OLD.oauth_refresh_enc IS NOT NULL AND NEW.oauth_refresh_enc IS NULL) THEN
    INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
    VALUES (NEW.id, 'secret_cleared', 'recorded',
            jsonb_build_object('key', NEW.key, 'provider', NEW.provider));
  END IF;
  IF NEW.oauth_connected_at IS DISTINCT FROM OLD.oauth_connected_at AND NEW.oauth_connected_at IS NOT NULL THEN
    INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
    VALUES (NEW.id, 'oauth_connected', 'ok',
            jsonb_build_object('key', NEW.key, 'oauth_expires_at', NEW.oauth_expires_at, 'oauth_scope', NEW.oauth_scope));
  END IF;
  IF NEW.last_test_at IS DISTINCT FROM OLD.last_test_at AND NEW.last_test_at IS NOT NULL THEN
    INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
    VALUES (NEW.id, 'connection_tested', CASE WHEN NEW.last_test_status = 'ok' THEN 'ok' ELSE 'failed' END,
            jsonb_build_object('key', NEW.key, 'test_status', NEW.last_test_status));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_intfw_connections_event ON public.intfw_connections;
CREATE TRIGGER a_intfw_connections_event BEFORE UPDATE ON public.intfw_connections
  FOR EACH ROW EXECUTE FUNCTION public.intfw_connection_event();

-- Public shape: never a secret/token, only presence + key id + state.
CREATE OR REPLACE FUNCTION public.intfw_connection_json(c public.intfw_connections) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'key', c.key, 'provider', c.provider, 'display_name', c.display_name,
    'enabled', c.enabled, 'auth_type', c.auth_type, 'config', c.config,
    'has_secret', c.secret_enc IS NOT NULL, 'secret_key_id', c.secret_key_id,
    'secret_rotated_at', c.secret_rotated_at,
    'oauth_connected', c.oauth_access_enc IS NOT NULL,
    'oauth_expires_at', c.oauth_expires_at, 'oauth_scope', c.oauth_scope,
    'oauth_connected_at', c.oauth_connected_at,
    'last_test_status', c.last_test_status, 'last_test_at', c.last_test_at,
    'last_test_detail', c.last_test_detail,
    'version', c.version, 'updated_at', c.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.intfw_connections_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.intfw_connection_json(c) ORDER BY c.key) FROM public.intfw_connections c), '[]'::jsonb));
END $$;

-- Admin save (data + activation only): upsert by key. p_secret_enc is the
-- vault envelope the API made; NULL keeps the stored secret, p_clear_secret
-- removes it and the OAuth tokens (and disables). Enabling requires a credential for the auth
-- type: api_key/webhook need a secret, oauth2 needs client config (the
-- connect step then stores tokens), none needs nothing.
CREATE OR REPLACE FUNCTION public.intfw_connection_save(p_json jsonb, p_secret_enc text,
  p_secret_key_id text, p_clear_secret boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE; before jsonb; v_key text; v_enabled boolean; v_auth text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  v_key := p_json->>'key'; v_enabled := COALESCE((p_json->>'enabled')::boolean, false);
  v_auth := COALESCE(p_json->>'auth_type', 'api_key');
  IF v_key IS NULL OR v_key !~ '^[a-z][a-z0-9_-]{1,60}$'
     OR COALESCE(btrim(p_json->>'provider'), '') = '' OR COALESCE(btrim(p_json->>'display_name'), '') = ''
     OR v_auth NOT IN ('api_key', 'oauth2', 'webhook', 'none')
     OR jsonb_typeof(COALESCE(p_json->'config', '{}'::jsonb)) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'key, provider, display_name, auth_type and a config object are required.'));
  END IF;
  SELECT * INTO cur FROM public.intfw_connections WHERE key = v_key FOR UPDATE;
  before := CASE WHEN cur.id IS NULL THEN NULL ELSE public.intfw_connection_json(cur) END;
  -- PLAN14-10: a failed connection test never shows enabled. Re-enabling the same config, auth
  -- type and stored secret after a failed test is refused; changing the config or entering a new
  -- secret (or a fresh successful test) is the way back, so the failure stays visible until fixed.
  IF v_enabled AND cur.id IS NOT NULL AND cur.last_test_status IS NOT NULL
     AND cur.last_test_status <> 'ok' AND p_secret_enc IS NULL AND NOT COALESCE(p_clear_secret, false)
     AND v_auth = cur.auth_type
     AND COALESCE(p_json->'config', '{}'::jsonb) = cur.config THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'The last connection test failed; fix the connection or its secret, test again, and only then enable it.'));
  END IF;
  IF v_enabled AND v_auth IN ('api_key', 'webhook')
     AND COALESCE(p_secret_enc, CASE WHEN p_clear_secret THEN NULL ELSE cur.secret_enc END) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A secret is required before this connection can be enabled.'));
  END IF;
  IF v_enabled AND v_auth = 'oauth2'
     AND (COALESCE(p_json->'config'->>'client_id', '') = '' OR COALESCE(p_json->'config'->>'authorize_url', '') !~ '^https://'
       OR COALESCE(p_json->'config'->>'token_url', '') !~ '^https://' OR COALESCE(p_json->'config'->>'redirect_uri', '') !~ '^https://'
       OR COALESCE(p_secret_enc, CASE WHEN p_clear_secret THEN NULL ELSE cur.secret_enc END) IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'OAuth client id, authorize/token/redirect https URLs and the client secret are required before enabling.'));
  END IF;
  INSERT INTO public.intfw_connections (key, provider, display_name, enabled, auth_type, config,
      secret_enc, secret_key_id, secret_rotated_at, created_by, updated_by)
  VALUES (v_key, btrim(p_json->>'provider'), btrim(p_json->>'display_name'), v_enabled, v_auth,
      COALESCE(p_json->'config', '{}'::jsonb),
      CASE WHEN p_clear_secret THEN NULL ELSE p_secret_enc END,
      CASE WHEN p_clear_secret THEN NULL ELSE p_secret_key_id END,
      CASE WHEN p_secret_enc IS NOT NULL THEN now() END, public.app_actor(), public.app_actor())
  ON CONFLICT (key) DO UPDATE SET
    provider = EXCLUDED.provider, display_name = EXCLUDED.display_name,
    enabled = CASE WHEN p_clear_secret THEN false ELSE EXCLUDED.enabled END,
    auth_type = EXCLUDED.auth_type, config = EXCLUDED.config,
    secret_enc = CASE WHEN p_clear_secret THEN NULL
                      WHEN p_secret_enc IS NOT NULL THEN p_secret_enc
                      ELSE public.intfw_connections.secret_enc END,
    secret_key_id = CASE WHEN p_clear_secret THEN NULL
                         WHEN p_secret_enc IS NOT NULL THEN p_secret_key_id
                         ELSE public.intfw_connections.secret_key_id END,
    secret_rotated_at = CASE WHEN p_secret_enc IS NOT NULL THEN now()
                             ELSE public.intfw_connections.secret_rotated_at END,
    oauth_access_enc = CASE WHEN p_clear_secret THEN NULL ELSE public.intfw_connections.oauth_access_enc END,
    oauth_refresh_enc = CASE WHEN p_clear_secret THEN NULL ELSE public.intfw_connections.oauth_refresh_enc END,
    oauth_expires_at = CASE WHEN p_clear_secret THEN NULL ELSE public.intfw_connections.oauth_expires_at END,
    oauth_scope = CASE WHEN p_clear_secret THEN NULL ELSE public.intfw_connections.oauth_scope END,
    oauth_connected_at = CASE WHEN p_clear_secret THEN NULL ELSE public.intfw_connections.oauth_connected_at END,
    updated_by = public.app_actor()
  RETURNING * INTO cur;
  PERFORM public.ext_audit('intfw_connection_save', 'intfw_connection', cur.key, before,
    public.intfw_connection_json(cur), btrim(p_reason));
  RETURN public.intfw_connection_json(cur);
END $$;

-- Server-only door: the API reads the envelopes to test/call/refresh. Proof:
-- a signed-in admin-settings editor, or the signed ext_verify job (public
-- OAuth callback path). Anyone else is refused in the database.
CREATE OR REPLACE FUNCTION public.intfw_connection_for(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
      RAISE EXCEPTION 'permission denied: integration secrets are read only by a signed job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  RETURN (SELECT jsonb_build_object('found', c.id IS NOT NULL, 'id', c.id, 'key', p_key,
      'provider', c.provider, 'display_name', c.display_name, 'enabled', COALESCE(c.enabled, false), 'auth_type', c.auth_type,
      'config', COALESCE(c.config, '{}'::jsonb), 'secret_enc', c.secret_enc,
      'oauth_access_enc', c.oauth_access_enc, 'oauth_refresh_enc', c.oauth_refresh_enc,
      'oauth_expires_at', c.oauth_expires_at, 'oauth_scope', c.oauth_scope)
    FROM (SELECT 1) one LEFT JOIN public.intfw_connections c ON c.key = p_key);
END $$;

-- Adoption of a main connector (scim/esign/erp/jira/release/teams) into the
-- framework mirror, atomically: lock the ext row, preserve its whole config
-- (allowlisted keys, never secret material) and create the mirror ONLY when
-- absent. ON CONFLICT DO NOTHING means a concurrent adoption or an admin's
-- framework save is never overwritten; the loser reads the winning row.
-- `adopted` is true only for the call that created the mirror.
CREATE OR REPLACE FUNCTION public.intfw_ext_adopt(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ext record; cur public.intfw_connections%ROWTYPE; v_config jsonb; v_created boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('scim', 'esign', 'erp', 'jira', 'release', 'teams') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a main connector kind can be adopted.'));
  END IF;
  SELECT kind, enabled, config, secret_enc INTO ext
    FROM public.ext_integration_settings WHERE kind = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  v_config := jsonb_build_object('test_path', '/') || COALESCE((
    SELECT jsonb_object_agg(e.key, e.value)
      FROM jsonb_each(COALESCE(ext.config, '{}'::jsonb)) e
     WHERE e.key IN ('base_url', 'test_path', 'provider', 'project_key', 'system_name',
                     'company_code', 'issuer', 'direction', 'conflict_policy',
                     'sync_interval_minutes', 'push_path', 'channel', 'team_name',
                     'notify_on', 'message_format')), '{}'::jsonb);
  INSERT INTO public.intfw_connections (key, provider, display_name, enabled, auth_type, config,
      secret_enc, secret_key_id, secret_rotated_at, created_by, updated_by)
  VALUES (p_key, p_key, p_key, ext.enabled,
      CASE WHEN ext.secret_enc IS NULL THEN 'none' ELSE 'api_key' END, v_config,
      ext.secret_enc,
      CASE WHEN ext.secret_enc LIKE 'v2:%' THEN split_part(ext.secret_enc, ':', 2)
           WHEN ext.secret_enc IS NOT NULL THEN 'legacy' END,
      CASE WHEN ext.secret_enc IS NOT NULL THEN now() END,
      public.app_actor(), public.app_actor())
  ON CONFLICT (key) DO NOTHING
  RETURNING * INTO cur;
  v_created := cur.id IS NOT NULL;
  IF NOT v_created THEN
    SELECT * INTO cur FROM public.intfw_connections WHERE key = p_key FOR UPDATE;
  ELSE
    PERFORM public.ext_audit('intfw_ext_adopted', 'intfw_connection', cur.key, NULL,
      public.intfw_connection_json(cur), btrim(p_reason));
  END IF;
  RETURN public.intfw_connection_json(cur) || jsonb_build_object('adopted', v_created);
END $$;

-- Secret rotation: rewrap (or replace) the stored envelopes under the active
-- key. The API decrypts with the ring and passes fresh envelopes; the door
-- records key id + time and audits without any secret material.
CREATE OR REPLACE FUNCTION public.intfw_secret_rotated(p_key text, p_secret_enc text,
  p_access_enc text, p_refresh_enc text, p_key_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.intfw_connections SET
    auth_type = CASE WHEN p_secret_enc IS NOT NULL AND auth_type = 'none' THEN 'api_key' ELSE auth_type END,
    secret_enc = COALESCE(p_secret_enc, secret_enc),
    oauth_access_enc = COALESCE(p_access_enc, oauth_access_enc),
    oauth_refresh_enc = COALESCE(p_refresh_enc, oauth_refresh_enc),
    secret_key_id = p_key_id, secret_rotated_at = now(), updated_by = public.app_actor()
  WHERE key = p_key RETURNING * INTO cur;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('intfw_secret_rotated', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('secret_key_id', p_key_id), btrim(p_reason));
  RETURN public.intfw_connection_json(cur);
END $$;

-- OAuth state: save (admin starting a connect) and single-use consume
-- (callback). Consume refuses unknown, reused or expired state.
CREATE OR REPLACE FUNCTION public.intfw_oauth_state_save(p_key text, p_state_hash text,
  p_verifier_enc text, p_redirect_uri text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.intfw_connections%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.intfw_connections WHERE key = p_key;
  IF c.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT c.enabled OR c.auth_type <> 'oauth2' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Enable this OAuth connection in Settings first.'));
  END IF;
  DELETE FROM public.intfw_oauth_states WHERE connection_id = c.id AND (consumed_at IS NOT NULL OR expires_at < now());
  INSERT INTO public.intfw_oauth_states (state_hash, connection_id, code_verifier_enc, redirect_uri, created_by)
  VALUES (p_state_hash, c.id, p_verifier_enc, p_redirect_uri, public.app_actor());
  PERFORM public.ext_audit('intfw_oauth_started', 'intfw_connection', c.key, NULL, NULL, btrim(p_reason));
  RETURN jsonb_build_object('key', c.key, 'expires_in_seconds', 600);
END $$;

CREATE OR REPLACE FUNCTION public.intfw_oauth_state_consume(p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.intfw_oauth_states%ROWTYPE; c public.intfw_connections%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
    RAISE EXCEPTION 'permission denied: OAuth state is consumed only by a signed job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.intfw_oauth_states SET consumed_at = now()
  WHERE state_hash = p_state_hash AND consumed_at IS NULL AND expires_at > now()
  RETURNING * INTO s;
  IF s.state_hash IS NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The OAuth state is unknown, expired or already used. Start the connection again.'));
  END IF;
  SELECT * INTO c FROM public.intfw_connections WHERE id = s.connection_id;
  RETURN jsonb_build_object('key', c.key, 'code_verifier_enc', s.code_verifier_enc, 'redirect_uri', s.redirect_uri);
END $$;

CREATE OR REPLACE FUNCTION public.intfw_oauth_tokens_save(p_key text, p_access_enc text,
  p_refresh_enc text, p_expires_at timestamptz, p_scope text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
      RAISE EXCEPTION 'permission denied: OAuth tokens are stored only by a signed job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  UPDATE public.intfw_connections SET
    oauth_access_enc = p_access_enc,
    oauth_refresh_enc = COALESCE(p_refresh_enc, oauth_refresh_enc),
    oauth_expires_at = p_expires_at, oauth_scope = p_scope, oauth_connected_at = now()
  WHERE key = p_key RETURNING * INTO cur;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('intfw_oauth_connected', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('oauth_expires_at', p_expires_at, 'oauth_scope', p_scope), left(COALESCE(p_reason, 'oauth connect'), 2000));
  RETURN public.intfw_connection_json(cur);
END $$;

CREATE OR REPLACE FUNCTION public.intfw_test_record(p_key text, p_status text, p_detail text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status NOT IN ('ok', 'auth_failed', 'expired', 'unreachable', 'provider_error', 'not_configured') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.intfw_connections SET last_test_status = p_status, last_test_at = now(),
    last_test_detail = left(p_detail, 500), updated_by = public.app_actor()
  WHERE key = p_key RETURNING * INTO cur;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('intfw_connection_tested', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('test_status', p_status), btrim(p_reason));
  RETURN public.intfw_connection_json(cur);
END $$;

-- Delete connection button: removes the framework row (config, secret, OAuth
-- tokens, states and events cascade with it) in one audited write. Inbound
-- sources linked to it (9996) are disabled in the same write, so their
-- webhook/API keys cannot keep accepting pushes for a deleted connection
-- (the FK only nulls the link). An adopted main connector is disabled with
-- config and secret wiped in its own store by the API first, so no copy
-- survives and nothing revives the connection.
CREATE OR REPLACE FUNCTION public.intfw_connection_delete(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE; before jsonb; inbound_off integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.intfw_connections WHERE key = p_key FOR UPDATE;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  before := public.intfw_connection_json(cur);
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'inbound_sources'
               AND column_name = 'connection_key') THEN
    EXECUTE 'UPDATE public.inbound_sources SET enabled = false WHERE connection_key = $1'
      USING cur.key;
    GET DIAGNOSTICS inbound_off = ROW_COUNT;
  END IF;
  DELETE FROM public.intfw_connections WHERE id = cur.id;
  PERFORM public.ext_audit('intfw_connection_deleted', 'intfw_connection', cur.key, before,
    jsonb_build_object('key', cur.key, 'deleted', true,
      'inbound_sources_disabled', inbound_off), btrim(p_reason));
  RETURN jsonb_build_object('key', cur.key, 'deleted', true,
    'inbound_sources_disabled', inbound_off);
END $$;

CREATE OR REPLACE FUNCTION public.intfw_events_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'event_type', e.event_type, 'status', e.status,
        'detail', e.detail, 'created_at', e.created_at) ORDER BY e.created_at DESC)
    FROM (SELECT ev.id, ev.event_type, ev.status, ev.detail, ev.created_at
          FROM public.intfw_events ev
          JOIN public.intfw_connections c ON c.id = ev.connection_id
          WHERE c.key = p_key ORDER BY ev.created_at DESC LIMIT 100) e), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['intfw_connection_event()', 'intfw_connection_json(intfw_connections)',
      'intfw_connections_json()', 'intfw_connection_save(jsonb,text,text,boolean,text)',
      'intfw_connection_for(text)', 'intfw_ext_adopt(text,text)',
      'intfw_secret_rotated(text,text,text,text,text,text)',
      'intfw_oauth_state_save(text,text,text,text,text)', 'intfw_oauth_state_consume(text)',
      'intfw_oauth_tokens_save(text,text,text,timestamptz,text,text)',
      'intfw_test_record(text,text,text,text)', 'intfw_connection_delete(text,text)',
      'intfw_events_json(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb),
    ext_audit(text, text, text, jsonb, jsonb, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION intfw_connections_json(),
      intfw_connection_save(jsonb, text, text, boolean, text), intfw_connection_for(text),
      intfw_ext_adopt(text, text),
      intfw_secret_rotated(text, text, text, text, text, text),
      intfw_oauth_state_save(text, text, text, text, text), intfw_oauth_state_consume(text),
      intfw_oauth_tokens_save(text, text, text, timestamptz, text, text),
      intfw_test_record(text, text, text, text), intfw_connection_delete(text, text),
      intfw_events_json(text) TO pmis_app;
  END IF;
END $$;

-- Data reset: KEEP (connection configuration, vault envelopes and event
-- history are organisation records and audit history, like 9619).
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('integration_framework_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'integration_framework',
          'tables', jsonb_build_array('intfw_connections', 'intfw_oauth_states', 'intfw_events')),
        'Generic integration framework: secret vault with rotation, OAuth2+PKCE, connection test (migration 9991).');

-- Explicit forced RLS (static coverage gate reads these lines; the loop above applies the same at runtime).
ALTER TABLE public.intfw_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_connections FORCE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_oauth_states FORCE ROW LEVEL SECURITY;

-- Data-reset classification (legal-hold gate): connections are organisation configuration with
-- encrypted secrets (KEEP, like ext_integration_settings), events are a journal (LOG), and OAuth
-- states are single-use transient rows (DELETE). Plan patched in place (0361 pattern).
DO $$
DECLARE def text; anchor text := '(''ai_ask_sessions'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''intfw_connections''' IN def) = 0 THEN
    IF position('''region_aliases''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: region_aliases anchor was not found'; END IF;
    def := replace(def, '''region_aliases''', '''region_aliases'', ''intfw_connections''');
  END IF;
  IF position('''intfw_events''' IN def) = 0 THEN
    IF position('''automation_flow_fires''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flow_fires anchor was not found'; END IF;
    def := replace(def, '''automation_flow_fires''', '''automation_flow_fires'', ''intfw_events''');
  END IF;
  -- intfw_oauth_states is a DELETE row in the VALUES list (9734 pattern), not an
  -- array element: insert a whole row after the ai_ask_sessions row, never a
  -- fifth value into that row.
  IF position('''intfw_oauth_states''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: ai_ask_sessions delete anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) ||
      '    (''intfw_oauth_states'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),');
  END IF;
  EXECUTE def;
END $$;

-- Delete order and grant for the transient OAuth states (9734 pattern): the
-- reset owner deletes them with the notifications part, before the baselines.
-- report_alert_pending keeps its place directly before baseline_entries
-- (9943, restored by 9968): the states go before it, never between it and
-- the baseline pair.
DO $$
DECLARE r record; def text; marker text := '''report_alert_pending'', ''baseline_entries'', ''baseline_versions'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''intfw_oauth_states''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''intfw_oauth_states'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;
GRANT SELECT, DELETE ON public.intfw_oauth_states TO pmis_reset_owner;
