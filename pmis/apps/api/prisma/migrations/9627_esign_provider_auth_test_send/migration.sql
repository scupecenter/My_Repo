-- 9627_esign_provider_auth_test_send: e-signature provider-specific auth + test-send (FT-39 audit gap #3).
-- Mirror: db/sql/9627_esign_provider_auth_test_send.sql (kept identical to prisma/migrations/9627_esign_provider_auth_test_send/migration.sql).
--
-- WHAT THIS CHANGES. The e-sign provider auth is modelled instead of one generic bearer POST, and an
-- admin can validate the configured credentials without sending anything.
--   * Settings: no database change is needed for the provider fields themselves. The setting config is
--     a jsonb object (ext_setting_save takes any config object), so the new esign fields live in the API
--     validation (configSchema) and flow through ext_settings_json() unchanged: provider (docusign,
--     dropbox_sign, generic — already stored), esign_account_id (the DocuSign account ID / Dropbox Sign
--     account ID), esign_auth_mode (bearer, oauth_client_credentials, oauth_jwt), esign_oauth_client_id
--     (the DocuSign integration key / OAuth client id), esign_oauth_token_url, esign_oauth_scope and
--     esign_oauth_user_id (the DocuSign user id impersonated by the JWT grant), esign_userinfo_url (the
--     endpoint test-send validates against; provider defaults apply when it is left out). The stored
--     secret stays the single encrypted slot and is never returned: plain text is the provider API key /
--     bearer token; a JSON envelope {"api_key", "oauth_client_secret?"} holds the API key plus the OAuth
--     client secret (or the RSA private key for the JWT grant) when an OAuth mode needs both.
--     Enabling with an OAuth mode requires the fields that mode needs (service check); the JWT mode is
--     DocuSign-only (Dropbox Sign has no JWT grant: API key, or an OAuth authorization-code flow that is
--     not modelled here). The integration stays OFF by default.
--   * Auth: bearer mode keeps the current behaviour for generic providers (Authorization: Bearer), sends
--     HTTP Basic with the API key as the username for Dropbox Sign, and for DocuSign uses the bearer
--     access token. oauth_client_credentials exchanges client_id + client secret at the configured token
--     URL; oauth_jwt signs a RS256 JWT (iss = client id, sub = configured user id, aud = token-URL origin)
--     and exchanges it with the jwt-bearer grant. Both then call the provider with the access token.
--     sendEnvelope() posts to the same admin-configured base_url + push_path with the same envelope body,
--     plus provider and account_id, so a provider failure still keeps the draft with the error.
--   * Test-send: POST /integrations/esign/test-send (admin, reason, audited) resolves the provider auth
--     exactly as sendEnvelope does, then calls the validation endpoint (the configured esign_userinfo_url,
--     else DocuSign {token-URL origin}/oauth/userinfo, else Dropbox Sign https://api.hellosign.com/v3/account;
--     generic providers need an explicit esign_userinfo_url) with a GET and records the run. No envelope
--     is created, no document is sent, and no secret or token is ever returned or logged. The run is
--     listed by GET /integrations/esign/tests.
--   * Links: esign_test_runs rows link to the setting by provider + auth_mode + account_id (the same
--     values the admin entered; no foreign key to ext_integration_settings, so a settings change never
--     blocks the test history) and to the provider account named in the provider answer when the provider
--     returns one (DocuSign accounts[0].account_id, Dropbox Sign account.account_id), which is recorded
--     as evidence next to the configured account id. No foreign key to esign_envelopes: a test-send
--     validates credentials, it does not send an envelope.
--   * Relations: endpoint_host holds only the host of the validation endpoint (never a URL with a secret
--     or a token); error holds only the failure class (provider answered N, provider request failed,
--     provider URL refused, no validation endpoint configured, provider signing key cannot be read).
--   * Triggers: test-send is the single firing point (the audited admin endpoint above); no silent
--     auto-test is wired into any flow; no background job is added.
--   * Input: the stored esign setting (enabled, config, decrypted secret envelope) plus the admin reason.
--     Output: one esign_test_runs row (ok true/false with the error when failed) returned to the caller.
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations (9619-9622):
-- no kind is added or changed, and the only shared function patched is data_reset_plan(), appended to
-- its KEEP list from the live definition the same way 9619 does, so no other table is ever dropped.

CREATE TABLE IF NOT EXISTS public.esign_test_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider     text NOT NULL CHECK (provider IN ('docusign', 'dropbox_sign', 'generic')),
  auth_mode    text NOT NULL CHECK (auth_mode IN ('bearer', 'oauth_client_credentials', 'oauth_jwt')),
  account_id   text CHECK (account_id IS NULL OR char_length(btrim(account_id)) BETWEEN 1 AND 200),
  endpoint_host text NOT NULL CHECK (char_length(btrim(endpoint_host)) BETWEEN 1 AND 253),
  ok           boolean NOT NULL,
  error        text CHECK (error IS NULL OR char_length(error) <= 500),
  tested_by    uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS esign_test_runs_created_idx ON public.esign_test_runs (created_at DESC);
CREATE INDEX IF NOT EXISTS esign_test_runs_provider_idx ON public.esign_test_runs (provider, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['esign_test_runs'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;

-- Row-level security (9178 pattern): the table is closed to pmis_app by grants AND by RLS.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['esign_test_runs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.esign_test_json(p public.esign_test_runs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'provider', p.provider, 'auth_mode', p.auth_mode,
    'account_id', p.account_id, 'endpoint_host', p.endpoint_host, 'ok', p.ok,
    'error', p.error, 'tested_by', p.tested_by, 'created_at', p.created_at)
$$;

-- Server-only: records one test-send run (the API resolved the provider auth and called the provider first).
CREATE OR REPLACE FUNCTION public.esign_test_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.esign_test_runs%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('esign');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF COALESCE(p_json->>'provider', '') NOT IN ('docusign', 'dropbox_sign', 'generic') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown e-sign provider.'));
  END IF;
  IF COALESCE(p_json->>'auth_mode', '') NOT IN ('bearer', 'oauth_client_credentials', 'oauth_jwt') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown e-sign sign-in mode.'));
  END IF;
  IF NULLIF(btrim(COALESCE(p_json->>'endpoint_host', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A validation endpoint host is required.'));
  END IF;
  IF COALESCE(p_json->>'ok', '') NOT IN ('true', 'false') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The test result is required.'));
  END IF;
  INSERT INTO public.esign_test_runs (provider, auth_mode, account_id, endpoint_host, ok, error, tested_by)
  VALUES (btrim(p_json->>'provider'), btrim(p_json->>'auth_mode'),
          NULLIF(btrim(COALESCE(p_json->>'account_id', '')), ''),
          btrim(p_json->>'endpoint_host'), (p_json->>'ok')::boolean,
          NULLIF(left(COALESCE(p_json->>'error', ''), 500), ''), public.app_actor())
  RETURNING * INTO row;
  PERFORM public.ext_audit('esign_test_record', 'esign_test_run', row.id::text, NULL,
    jsonb_build_object('provider', row.provider, 'auth_mode', row.auth_mode,
                       'account_id', row.account_id, 'endpoint_host', row.endpoint_host,
                       'ok', row.ok, 'error', row.error), btrim(p_reason));
  RETURN public.esign_test_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.esign_tests_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.esign_test_json(t) ORDER BY t.created_at DESC)
    FROM (SELECT * FROM public.esign_test_runs ORDER BY created_at DESC LIMIT 200) t), '[]'::jsonb));
END $$;

-- Data reset: KEEP (test history is organisation audit history, like the envelopes themselves).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('esign_test_runs' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''esign_test_runs'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['esign_test_json(esign_test_runs)', 'esign_test_record(jsonb,text)',
      'esign_tests_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_audit(text, text, text, jsonb, jsonb, text),
    wf_err(text, jsonb) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION esign_test_record(jsonb, text), esign_tests_json()
      TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('esign_provider_auth_test_send_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'esign_provider_auth_test_send',
          'tables', jsonb_build_array('esign_test_runs')),
        'E-signature provider-specific auth + test-send (migration 9627).');
