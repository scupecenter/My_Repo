-- 12732_connector_framework_central (package 1: central connector framework).
-- Mirror: apps/api/prisma/migrations/12732_connector_framework_central/migration.sql (kept identical).
--
-- One catalog (API framework/catalog.ts), one Settings place with nine tabs
-- and a five-section form, and ONE Test fingerprint gate enforced in the
-- database doors themselves, so every save/activate door is covered:
--   * intfw_connection_save refuses enabled=true unless a fresh (24h)
--     successful test/smoke is recorded against the fingerprint of the
--     exact provider + auth_type + config being enabled.
--   * ext_setting_save (the adopted side connectors) refuses the same way
--     against its own recorded test fingerprint.
--   * Any config edit changes the fingerprint; any secret/token change or
--     clear invalidates the stored proof in the same write. Draft -> Test
--     -> Enable is the only path. There is no gate-off switch and no
--     environment/server-file input.
--   * Delete is complete: connection row (config, sealed secret, OAuth
--     tokens, states, events cascade), webhook subscriptions, inbound
--     keys of linked sources (sources disabled and unlinked), pending/dead
--     automation_event_outbox rows of the connection, and the adopted ext
--     row itself (ext_setting_delete). The audit trail stays.
--   * Delivery rides the ONE outbox: intfw_delivery_enqueue writes
--     automation_event_outbox (dedupe-key idempotent) plus the delivery
--     log row in intfw_events. No parallel queue or table is created.
--   * settings_registry lists every catalog connector OFF by default.
-- Additive and repeatable: doors are replaced in place with their prior
-- logic preserved, ext_setting_save is patched from its live definition.

-- ------------------------------------------------ fingerprint helpers
CREATE OR REPLACE FUNCTION public.intfw_strip_volatile(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; v jsonb; out jsonb;
BEGIN
  IF jsonb_typeof(p_value) = 'object' THEN
    out := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each(p_value) LOOP
      IF k IN ('smoke_gate','smoke_status','smoke_at','smoke_detail','smoke_config_hash',
               'last_test_status','last_test_at','last_test_detail','circuit',
               'subscription_id','subscription_expires_at','expires_at','renewal_due',
               'last_success_at','last_error','last_error_at','health_status',
               '_jira_activation_proof') THEN
        CONTINUE;
      END IF;
      IF public.intfw_strip_volatile(v) <> '{}'::jsonb THEN
        out := out || jsonb_build_object(k, public.intfw_strip_volatile(v));
      END IF;
    END LOOP;
    RETURN out;
  ELSIF jsonb_typeof(p_value) = 'array' THEN
    SELECT coalesce(jsonb_agg(public.intfw_strip_volatile(elem) ORDER BY ord), '[]'::jsonb)
      INTO out FROM jsonb_array_elements(p_value) WITH ORDINALITY AS t(elem, ord);
    RETURN out;
  END IF;
  RETURN p_value;
END $$;

-- Canonical JSON matching the API fingerprint.ts canonicalJson: object keys
-- sorted bytewise at every depth, no insignificant whitespace.
CREATE OR REPLACE FUNCTION public.intfw_canonical_json(p_value jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE parts text;
BEGIN
  IF jsonb_typeof(p_value) = 'object' THEN
    SELECT coalesce(string_agg(to_jsonb(key)::text || ':' || public.intfw_canonical_json(value),
                               ',' ORDER BY key COLLATE "C"), '')
      INTO parts FROM jsonb_each(p_value);
    RETURN '{' || parts || '}';
  ELSIF jsonb_typeof(p_value) = 'array' THEN
    SELECT coalesce(string_agg(public.intfw_canonical_json(elem), ',' ORDER BY ord), '')
      INTO parts FROM jsonb_array_elements(p_value) WITH ORDINALITY AS t(elem, ord);
    RETURN '[' || parts || ']';
  END IF;
  RETURN p_value::text;
END $$;

CREATE OR REPLACE FUNCTION public.intfw_config_fingerprint(
  p_provider text, p_auth_type text, p_config jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(public.intfw_canonical_json(jsonb_build_object(
    'provider', p_provider, 'auth_type', p_auth_type,
    'config', public.intfw_strip_volatile(coalesce(p_config, '{}'::jsonb)))), 'UTF8')), 'hex')
$$;

-- ------------------------------------------------ ext test proof columns
ALTER TABLE public.ext_integration_settings
  ADD COLUMN IF NOT EXISTS test_status text
    CHECK (test_status IN ('ok','auth_failed','expired','unreachable','provider_error','not_configured')),
  ADD COLUMN IF NOT EXISTS test_at timestamptz,
  ADD COLUMN IF NOT EXISTS test_detail text,
  ADD COLUMN IF NOT EXISTS test_fingerprint text;

-- ------------------------------------------------ intfw save door + gate
CREATE OR REPLACE FUNCTION public.intfw_connection_save(p_json jsonb, p_secret_enc text,
  p_secret_key_id text, p_clear_secret boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE; before jsonb; v_key text; v_enabled boolean;
  v_auth text; v_fp text; v_proof_ok boolean;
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
  -- Test fingerprint gate (12732): enabling needs a fresh successful test
  -- on this exact configuration, with the stored secret unchanged. A new
  -- connection, a config edit or a new/cleared secret must be saved as a
  -- draft, tested, then enabled. No bypass exists in any door.
  v_fp := public.intfw_config_fingerprint(btrim(p_json->>'provider'), v_auth,
            COALESCE(p_json->'config', '{}'::jsonb));
  v_proof_ok := cur.id IS NOT NULL
    AND p_secret_enc IS NULL AND NOT COALESCE(p_clear_secret, false)
    AND ((cur.last_test_status = 'ok' AND cur.last_test_at IS NOT NULL
          AND cur.last_test_at > now() - interval '24 hours'
          AND cur.smoke_config_hash = v_fp)
         -- Continuation, not activation: an already-enabled connection
         -- saved unchanged (system webhook renewal) keeps running.
         OR (cur.enabled AND v_fp = public.intfw_config_fingerprint(
               cur.provider, cur.auth_type, cur.config)));
  IF v_enabled AND NOT v_proof_ok THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'Test fingerprint gate: save the settings as a draft, run Test Connection successfully on this exact configuration, then enable. Any edit or secret change needs a new test.'));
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
      secret_enc, secret_key_id, secret_rotated_at, smoke_status, created_by, updated_by)
  VALUES (v_key, btrim(p_json->>'provider'), btrim(p_json->>'display_name'), v_enabled, v_auth,
      COALESCE(p_json->'config', '{}'::jsonb),
      CASE WHEN p_clear_secret THEN NULL ELSE p_secret_enc END,
      CASE WHEN p_clear_secret THEN NULL ELSE p_secret_key_id END,
      CASE WHEN p_secret_enc IS NOT NULL THEN now() END, 'never',
      public.app_actor(), public.app_actor())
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
    -- A secret change/clear invalidates the test proof in the same write.
    smoke_status = CASE WHEN p_secret_enc IS NOT NULL OR p_clear_secret THEN 'never'
                        ELSE public.intfw_connections.smoke_status END,
    smoke_config_hash = CASE WHEN p_secret_enc IS NOT NULL OR p_clear_secret THEN NULL
                             ELSE public.intfw_connections.smoke_config_hash END,
    last_test_status = CASE WHEN p_secret_enc IS NOT NULL OR p_clear_secret THEN NULL
                            ELSE public.intfw_connections.last_test_status END,
    last_test_at = CASE WHEN p_secret_enc IS NOT NULL OR p_clear_secret THEN NULL
                        ELSE public.intfw_connections.last_test_at END,
    updated_by = public.app_actor()
  RETURNING * INTO cur;
  PERFORM public.ext_audit('intfw_connection_save', 'intfw_connection', cur.key, before,
    public.intfw_connection_json(cur), btrim(p_reason));
  RETURN public.intfw_connection_json(cur);
END $$;

-- ------------------------------------------------ test record stamps fingerprint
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
    last_test_detail = left(p_detail, 500), updated_by = public.app_actor(),
    smoke_status = CASE WHEN p_status = 'ok' THEN 'passed' ELSE 'failed' END,
    smoke_at = now(),
    smoke_config_hash = CASE WHEN p_status = 'ok'
      THEN public.intfw_config_fingerprint(provider, auth_type, config) ELSE NULL END
  WHERE key = p_key RETURNING * INTO cur;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('intfw_connection_tested', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('test_status', p_status), btrim(p_reason));
  RETURN public.intfw_connection_json(cur);
END $$;

-- Smoke record: the stored hash is always the fingerprint of the stored
-- configuration, never a caller-supplied value.
CREATE OR REPLACE FUNCTION public.intfw_smoke_record(p_key text, p_ok boolean,
  p_detail jsonb, p_config_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.intfw_connections SET
    smoke_status = CASE WHEN p_ok THEN 'passed' ELSE 'failed' END,
    smoke_at = now(),
    smoke_detail = coalesce(p_detail, '{}'::jsonb),
    smoke_config_hash = CASE WHEN p_ok
      THEN public.intfw_config_fingerprint(provider, auth_type, config) ELSE NULL END,
    last_test_status = CASE WHEN p_ok THEN 'ok' ELSE last_test_status END,
    last_test_at = CASE WHEN p_ok THEN now() ELSE last_test_at END,
    last_success_at = CASE WHEN p_ok THEN now() ELSE last_success_at END,
    last_error = CASE WHEN p_ok THEN NULL ELSE left(coalesce(p_detail ->> 'summary', 'smoke test failed'), 500) END,
    last_error_at = CASE WHEN p_ok THEN last_error_at ELSE now() END,
    updated_by = public.app_actor()
  WHERE key = p_key RETURNING * INTO cur;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
  VALUES (cur.id, 'smoke_tested', CASE WHEN p_ok THEN 'ok' ELSE 'failed' END,
          jsonb_build_object('key', cur.key, 'smoke_status', cur.smoke_status));
  PERFORM public.ext_audit('intfw_smoke_tested', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('smoke_status', cur.smoke_status), btrim(p_reason));
  IF NOT p_ok THEN
    PERFORM public.integration_resilience_alert(
      'Connector smoke test failed: ' || cur.key,
      'The smoke test gate failed for ' || cur.display_name || '; activation stays blocked until it passes.',
      '/settings/security/integrations');
  END IF;
  RETURN public.intfw_connection_json(cur);
END $$;

-- ------------------------------------------------ complete delete
CREATE OR REPLACE FUNCTION public.intfw_connection_delete(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE; before jsonb;
  inbound_off integer := 0; keys_deleted integer := 0;
  subs_deleted integer := 0; outbox_deleted integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.intfw_connections WHERE key = p_key FOR UPDATE;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  before := public.intfw_connection_json(cur);
  -- Webhook subscriptions of this connection are deleted, not left active.
  IF to_regclass('public.intfw_webhook_subscriptions') IS NOT NULL THEN
    DELETE FROM public.intfw_webhook_subscriptions WHERE connection_key = cur.key;
    GET DIAGNOSTICS subs_deleted = ROW_COUNT;
  END IF;
  -- Linked inbound sources: keys deleted for good, source disabled/unlinked.
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'inbound_sources'
               AND column_name = 'connection_key') THEN
    IF to_regclass('public.inbound_keys') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.inbound_keys WHERE source_id IN '
           || '(SELECT id FROM public.inbound_sources WHERE connection_key = $1)'
        USING cur.key;
      GET DIAGNOSTICS keys_deleted = ROW_COUNT;
    END IF;
    EXECUTE 'UPDATE public.inbound_sources SET enabled = false, connection_key = NULL '
         || 'WHERE connection_key = $1' USING cur.key;
    GET DIAGNOSTICS inbound_off = ROW_COUNT;
  END IF;
  -- Pending/dead delivery rows of this connection leave the one outbox.
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DELETE FROM public.automation_event_outbox
     WHERE subject_key = 'connector:' || cur.key AND status IN ('pending', 'dead');
    GET DIAGNOSTICS outbox_deleted = ROW_COUNT;
  END IF;
  -- The row itself: config, sealed secret, OAuth tokens, states and the
  -- delivery log cascade with it. The audit trail (ext_audit) stays.
  DELETE FROM public.intfw_connections WHERE id = cur.id;
  PERFORM public.ext_audit('intfw_connection_deleted', 'intfw_connection', cur.key, before,
    jsonb_build_object('key', cur.key, 'deleted', true,
      'inbound_sources_disabled', inbound_off, 'inbound_keys_deleted', keys_deleted,
      'subscriptions_deleted', subs_deleted, 'outbox_deleted', outbox_deleted),
    btrim(p_reason));
  RETURN jsonb_build_object('key', cur.key, 'deleted', true,
    'inbound_sources_disabled', inbound_off, 'inbound_keys_deleted', keys_deleted,
    'subscriptions_deleted', subs_deleted, 'outbox_deleted', outbox_deleted);
END $$;


-- ------------------------------------------------ adopt side connectors
-- Adoption now covers sharepoint/onedrive too, and carries the ext test
-- proof into the mirror so an enabled adopted connector is never enabled
-- without a fresh fingerprint-matched test.
CREATE OR REPLACE FUNCTION public.intfw_ext_adopt(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ext record; cur public.intfw_connections%ROWTYPE; v_config jsonb; v_created boolean;
  v_proof boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack',
                   'zoom', 'google_meet', 'sharepoint', 'onedrive') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a main connector kind can be adopted.'));
  END IF;
  SELECT kind, enabled, config, secret_enc, test_status, test_at, test_fingerprint
    INTO ext FROM public.ext_integration_settings WHERE kind = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  v_config := jsonb_build_object('test_path', '/', 'template_key', p_key) || COALESCE((
    SELECT jsonb_object_agg(e.key, e.value)
      FROM jsonb_each(COALESCE(ext.config, '{}'::jsonb)) e
     WHERE e.key IN ('base_url', 'test_path', 'provider', 'project_key', 'system_name',
                     'company_code', 'issuer', 'direction', 'conflict_policy',
                     'sync_interval_minutes', 'push_path', 'channel', 'team_name',
                     'notify_on', 'message_format', 'tenant_id', 'client_id',
                     'organizer_upn', 'team_id', 'channel_id', 'cloud', 'timezone',
                     'graph_enabled', 'calendar_id', 'organizer_email', 'send_updates',
                     'auth_mode', 'account_id', 'host_email', 'api_base_url',
                     'oauth_base_url', 'workspace_name', 'deployment_mode',
                     'secret_expires_at', 'webhook_notification_url',
                     'site_hostname', 'site_path', 'drive_id', 'user_principal_name')), '{}'::jsonb);
  v_proof := ext.test_status = 'ok' AND ext.test_at IS NOT NULL
    AND ext.test_at > now() - interval '24 hours'
    AND ext.test_fingerprint = public.intfw_config_fingerprint(p_key, 'ext', ext.config);
  INSERT INTO public.intfw_connections (key, provider, display_name, enabled, auth_type, config,
      secret_enc, secret_key_id, secret_rotated_at, smoke_status, smoke_at, smoke_config_hash,
      last_test_status, last_test_at, created_by, updated_by)
  VALUES (p_key, p_key, p_key, ext.enabled AND v_proof,
      CASE WHEN ext.secret_enc IS NULL THEN 'none' ELSE 'api_key' END, v_config,
      ext.secret_enc,
      CASE WHEN ext.secret_enc LIKE 'v2:%' THEN split_part(ext.secret_enc, ':', 2)
           WHEN ext.secret_enc IS NOT NULL THEN 'legacy' END,
      CASE WHEN ext.secret_enc IS NOT NULL THEN now() END,
      CASE WHEN v_proof THEN 'passed' ELSE 'never' END,
      CASE WHEN v_proof THEN ext.test_at END,
      CASE WHEN v_proof THEN public.intfw_config_fingerprint(p_key,
        CASE WHEN ext.secret_enc IS NULL THEN 'none' ELSE 'api_key' END, v_config) END,
      CASE WHEN v_proof THEN 'ok' END,
      CASE WHEN v_proof THEN ext.test_at END,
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

-- OAuth token save: a first connect or a scope change invalidates the
-- test proof (test again, then enable); a same-grant refresh does not.
CREATE OR REPLACE FUNCTION public.intfw_oauth_tokens_save(p_key text, p_access_enc text,
  p_refresh_enc text, p_expires_at timestamptz, p_scope text, p_reason text,
  p_refresh_expires_at timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE; v_invalidate boolean;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
      RAISE EXCEPTION 'permission denied: OAuth tokens are stored only by a signed job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  SELECT * INTO cur FROM public.intfw_connections WHERE key = p_key FOR UPDATE;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  v_invalidate := cur.oauth_connected_at IS NULL
    OR COALESCE(cur.oauth_scope, '') <> COALESCE(p_scope, '');
  UPDATE public.intfw_connections SET
    oauth_access_enc = p_access_enc,
    oauth_refresh_enc = COALESCE(p_refresh_enc, oauth_refresh_enc),
    oauth_expires_at = p_expires_at, oauth_scope = p_scope, oauth_connected_at = now(),
    oauth_refresh_status = CASE WHEN COALESCE(p_refresh_enc, oauth_refresh_enc) IS NOT NULL THEN 'ok' ELSE 'unknown' END,
    oauth_refresh_expires_at = COALESCE(p_refresh_expires_at, oauth_refresh_expires_at),
    oauth_refresh_failed_at = NULL, oauth_refresh_error = NULL,
    smoke_status = CASE WHEN v_invalidate THEN 'never' ELSE smoke_status END,
    smoke_config_hash = CASE WHEN v_invalidate THEN NULL ELSE smoke_config_hash END,
    last_test_status = CASE WHEN v_invalidate THEN NULL ELSE last_test_status END,
    last_test_at = CASE WHEN v_invalidate THEN NULL ELSE last_test_at END
  WHERE key = p_key RETURNING * INTO cur;
  PERFORM public.ext_audit('intfw_oauth_connected', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('oauth_expires_at', p_expires_at, 'oauth_scope', p_scope,
      'oauth_refresh_expires_at', cur.oauth_refresh_expires_at),
    left(COALESCE(p_reason, 'oauth connect'), 2000));
  RETURN public.intfw_connection_json(cur);
END $$;

-- ------------------------------------------------ ext side doors
-- Record an ext kind test proof (fingerprint of kind + config).
CREATE OR REPLACE FUNCTION public.ext_test_record(p_kind text, p_status text,
  p_detail text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status NOT IN ('ok','auth_failed','expired','unreachable','provider_error','not_configured') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.ext_integration_settings SET
    test_status = p_status, test_at = now(), test_detail = left(p_detail, 500),
    test_fingerprint = CASE WHEN p_status = 'ok'
      THEN public.intfw_config_fingerprint(p_kind, 'ext', config) ELSE NULL END,
    updated_at = now()
  WHERE kind = p_kind RETURNING * INTO cur;
  IF cur.kind IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('ext_integration_tested', 'ext_integration_setting', p_kind, NULL,
    jsonb_build_object('test_status', p_status), btrim(p_reason));
  RETURN jsonb_build_object('kind', cur.kind, 'test_status', cur.test_status,
    'test_at', cur.test_at, 'test_fingerprint', cur.test_fingerprint);
END $$;

-- Full delete of an adopted ext connector: the row itself goes, so no
-- config or sealed secret copy survives to revive it.
CREATE OR REPLACE FUNCTION public.ext_setting_delete(p_kind text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.ext_integration_settings WHERE kind = p_kind RETURNING * INTO cur;
  IF cur.kind IS NULL THEN
    RETURN jsonb_build_object('kind', p_kind, 'deleted', false);
  END IF;
  PERFORM public.ext_audit('ext_integration_setting_deleted', 'ext_integration_setting',
    p_kind, jsonb_build_object('enabled', cur.enabled, 'has_secret', cur.secret_enc IS NOT NULL),
    jsonb_build_object('kind', p_kind, 'deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'deleted', true);
END $$;

-- Patch ext_setting_save from its live definition: fingerprint gate on
-- enable + proof invalidation on secret change/clear, logic preserved.
DO $$
DECLARE d text; gate text; inv text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('Test fingerprint gate (12732)' IN d) = 0 THEN
    gate := '  -- Test fingerprint gate (12732): enabling needs a fresh successful '
      || 'test on this exact configuration with the stored secret unchanged.'
      || chr(10)
      || '  IF p_enabled AND NOT (cur.kind IS NOT NULL AND p_secret_enc IS NULL '
      || 'AND NOT COALESCE(p_clear_secret, false) AND ((cur.test_status = ''ok'' '
      || 'AND cur.test_at IS NOT NULL AND cur.test_at > now() - interval ''24 hours'' '
      || 'AND cur.test_fingerprint = public.intfw_config_fingerprint(p_kind, ''ext'', p_config)) '
      || 'OR (cur.enabled AND public.intfw_config_fingerprint(p_kind, ''ext'', p_config) '
      || '= public.intfw_config_fingerprint(p_kind, ''ext'', cur.config)))) THEN'
      || chr(10)
      || '    PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''detail'', '
      || chr(39) || 'Test fingerprint gate: save the settings as a draft, run Test Connection '
      || 'successfully on this exact configuration, then enable. Any edit or secret '
      || 'change needs a new test.' || chr(39) || '));'
      || chr(10) || '  END IF;' || chr(10);
    IF position('INSERT INTO public.ext_integration_settings' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: insert anchor was not found';
    END IF;
    d := replace(d, 'INSERT INTO public.ext_integration_settings',
                 gate || 'INSERT INTO public.ext_integration_settings');
    -- Invalidate the proof when the sealed secret changes or is cleared.
    inv := ', test_status = CASE WHEN p_secret_enc IS NOT NULL OR p_clear_secret THEN NULL '
      || 'ELSE public.ext_integration_settings.test_status END'
      || ', test_at = CASE WHEN p_secret_enc IS NOT NULL OR p_clear_secret THEN NULL '
      || 'ELSE public.ext_integration_settings.test_at END'
      || ', test_fingerprint = CASE WHEN p_secret_enc IS NOT NULL OR p_clear_secret THEN NULL '
      || 'ELSE public.ext_integration_settings.test_fingerprint END';
    IF position('version = public.ext_integration_settings.version + 1' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: version anchor was not found';
    END IF;
    d := replace(d, 'version = public.ext_integration_settings.version + 1',
                 'version = public.ext_integration_settings.version + 1' || inv);
    EXECUTE d;
  END IF;
END $$;

-- ------------------------------------------------ one outbox + delivery log
CREATE OR REPLACE FUNCTION public.intfw_delivery_enqueue(p_key text, p_event text,
  p_subject jsonb, p_dedupe_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE; inserted integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.intfw_connections WHERE key = p_key;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT cur.enabled THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'The connector is OFF; deliveries queue only for an enabled, tested connection.'));
  END IF;
  INSERT INTO public.automation_event_outbox
    (source, event, subject, subject_key, dedupe_key, status, attempts, available_at)
  VALUES ('connector:' || p_key, p_event,
          coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('connection_key', p_key),
          'connector:' || p_key, p_dedupe_key, 'pending', 0, now())
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
  VALUES (cur.id, 'delivery_queued', 'recorded',
          jsonb_build_object('key', p_key, 'event', p_event,
            'dedupe_key', p_dedupe_key, 'enqueued', inserted > 0));
  RETURN jsonb_build_object('key', p_key, 'event', p_event,
    'dedupe_key', p_dedupe_key, 'enqueued', inserted > 0,
    'table', 'automation_event_outbox');
END $$;

-- ------------------------------------------------ grants + forced RLS
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'intfw_strip_volatile(jsonb)', 'intfw_canonical_json(jsonb)',
      'intfw_config_fingerprint(text,text,jsonb)',
      'intfw_connection_save(jsonb,text,text,boolean,text)',
      'intfw_test_record(text,text,text,text)',
      'intfw_smoke_record(text,boolean,jsonb,text,text)',
      'intfw_connection_delete(text,text)',
      'ext_test_record(text,text,text,text)',
      'ext_setting_delete(text,text)',
      'intfw_delivery_enqueue(text,text,jsonb,text,text)',
      'intfw_ext_adopt(text,text)',
      'intfw_oauth_tokens_save(text,text,text,timestamptz,text,text,timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.intfw_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_connections FORCE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ext_integration_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_integration_settings FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------ settings registry: OFF
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
  ('integrations.framework', 'integrations', 'object',
   '{"enabled": false, "tabs": 9, "form_sections": 5, "test_max_age_hours": 24}'::jsonb,
   'intfw_connection_save', '/settings/security/integrations',
   'Central connector framework: one catalog, nine tabs, five-section form, Test fingerprint gate; every connector OFF by default.',
   'package 1 central connector framework (12732)', now()),
  ('integrations.connector.microsoft_teams', 'integrations', 'object', '{"enabled": false, "tab": 1, "package": 2}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Microsoft Teams connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.zoom', 'integrations', 'object', '{"enabled": false, "tab": 1, "package": 3}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Zoom connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.google_meet', 'integrations', 'object', '{"enabled": false, "tab": 1, "package": 4}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Google Meet connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.connect', 'integrations', 'object', '{"enabled": false, "tab": 1, "package": 2}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Connect connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.livekit', 'integrations', 'object', '{"enabled": false, "tab": 1, "package": 35}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'LiveKit connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.turn_coturn', 'integrations', 'object', '{"enabled": false, "tab": 1, "package": 42}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'TURN / coturn connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.pbx_sip_voip', 'integrations', 'object', '{"enabled": false, "tab": 1, "package": 53}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'PBX / SIP / VoIP connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.calendar_sync', 'integrations', 'object', '{"enabled": false, "tab": 1, "package": 37}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Calendar sync (Google / Outlook) connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.slack', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 5}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Slack connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.custom_channel', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 6}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Custom channel connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.resend', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 7}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Resend connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.sendgrid', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 7}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'SendGrid connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.mailgun', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 7}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Mailgun connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.smtp_email', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 17}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Email sending (SMTP / API) connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.gmail', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 49}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Gmail API connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.mail_graph_ews_imap', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 17}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Microsoft Graph / EWS / IMAP mail connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.whatsapp', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 16}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'WhatsApp connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.telegram', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 16}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Telegram connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.sms', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 16}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'SMS connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.smpp_inbound', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 45}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Two-way inbound / SMPP connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.push_notifications', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 8}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Push / Web Push (VAPID) connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.fcm', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 23}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Firebase Cloud Messaging connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.apns', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 23}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Apple Push (APNs) connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.expo', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 60}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Expo notifications connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.onesignal', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 60}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'OneSignal connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.discord', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 51}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Discord connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.mattermost_rocketchat', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 51}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Mattermost / Rocket.Chat connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.webex_jitsi', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 51}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Webex / Jitsi connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.viber_signal', 'integrations', 'object', '{"enabled": false, "tab": 2, "package": 51}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Viber / Signal connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.sso', 'integrations', 'object', '{"enabled": false, "tab": 3, "package": 10}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'SSO (OIDC / SAML / LDAP / Entra / Passkeys) connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.scim', 'integrations', 'object', '{"enabled": false, "tab": 3, "package": 14}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'SCIM provisioning connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.radius_tacacs', 'integrations', 'object', '{"enabled": false, "tab": 3, "package": 57}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'RADIUS / TACACS+ connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.virustotal_icap', 'integrations', 'object', '{"enabled": false, "tab": 3, "package": 58}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'VirusTotal / ICAP connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.ocr_clamav', 'integrations', 'object', '{"enabled": false, "tab": 3, "package": 30}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'OCR / ClamAV connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.kms_hsm', 'integrations', 'object', '{"enabled": false, "tab": 3, "package": 39}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'KMS / HSM / PKCS#11 connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.e2e_encryption', 'integrations', 'object', '{"enabled": false, "tab": 3, "package": 2}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'End-to-end encryption connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.ai_assistant', 'integrations', 'object', '{"enabled": false, "tab": 4, "package": 13}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'AI assistant connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.ai_providers', 'integrations', 'object', '{"enabled": false, "tab": 4, "package": 38}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'AI providers connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.ai_security_embeddings', 'integrations', 'object', '{"enabled": false, "tab": 4, "package": 25}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'AI security / embeddings connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.voice_translation', 'integrations', 'object', '{"enabled": false, "tab": 4, "package": 43}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Meeting voice, transcription and live translation connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.jira', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 18}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Jira connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.erp', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 22}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Generic ERP REST / OData connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.sap_s4hana', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 19}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'SAP S/4HANA connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.oracle_fusion', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 19}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Oracle Fusion connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.dynamics_365', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 20}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Dynamics 365 connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.odoo', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 21}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Odoo connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.netsuite_quickbooks_xero', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 47}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'NetSuite / QuickBooks / Xero connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.esign', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 24}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'E-signature connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.docusign', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 24}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'DocuSign connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.dropbox_sign', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 24}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Dropbox Sign connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.adobe_sign', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 48}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Adobe Sign connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.servicenow_zendesk', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 54}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'ServiceNow / Zendesk connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.edi', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 31}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'EDI connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.bi_powerbi_odata', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 33}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'BI / Power BI / OData connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.ms_project_primavera', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 36}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Microsoft Project / Primavera P6 connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.stripe_paypal', 'integrations', 'object', '{"enabled": false, "tab": 5, "package": 41}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Stripe / PayPal / licensing / marketplace connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.sharepoint_onedrive', 'integrations', 'object', '{"enabled": false, "tab": 6, "package": 15}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'SharePoint / OneDrive connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.onedrive', 'integrations', 'object', '{"enabled": false, "tab": 6, "package": 15}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'OneDrive connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.s3_minio', 'integrations', 'object', '{"enabled": false, "tab": 6, "package": 27}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'S3 / MinIO connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.azure_blob_gcs_webdav', 'integrations', 'object', '{"enabled": false, "tab": 6, "package": 50}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Azure Blob / GCS / WebDAV connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.ftp_sftp', 'integrations', 'object', '{"enabled": false, "tab": 6, "package": 59}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'FTP / SFTP connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.backup_restore_drive', 'integrations', 'object', '{"enabled": false, "tab": 6, "package": 28}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Backup / restore / Drive connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.weather', 'integrations', 'object', '{"enabled": false, "tab": 7, "package": 12}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Weather (Open-Meteo / MET Norway) connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.google_maps', 'integrations', 'object', '{"enabled": false, "tab": 7, "package": 26}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Google Maps connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.cloud_geocoding_routing', 'integrations', 'object', '{"enabled": false, "tab": 7, "package": 46}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Cloud geocoding / routing connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.oss_nms_telemetry', 'integrations', 'object', '{"enabled": false, "tab": 8, "package": 29}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'OSS / NMS telemetry connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.oss_snmp_syslog', 'integrations', 'object', '{"enabled": false, "tab": 8, "package": 44}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'OSS collector (SNMP / Syslog) connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.monitoring_alerting', 'integrations', 'object', '{"enabled": false, "tab": 8, "package": 55}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Monitoring / alerting / escalation connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.opentelemetry', 'integrations', 'object', '{"enabled": false, "tab": 8, "package": 40}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'OpenTelemetry / external monitoring connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.kafka_mqtt', 'integrations', 'object', '{"enabled": false, "tab": 8, "package": 56}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Kafka / MQTT bridge connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.generic_webhooks', 'integrations', 'object', '{"enabled": false, "tab": 8, "package": 9}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Generic webhooks connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.background_jobs', 'integrations', 'object', '{"enabled": false, "tab": 8, "package": 8}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Background jobs / automation connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.github_inbound', 'integrations', 'object', '{"enabled": false, "tab": 9, "package": 11}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'GitHub connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.gitlab_bitbucket', 'integrations', 'object', '{"enabled": false, "tab": 9, "package": 52}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'GitLab / Bitbucket connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.release', 'integrations', 'object', '{"enabled": false, "tab": 9, "package": 32}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Release publishing connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now()),
  ('integrations.connector.updater_support', 'integrations', 'object', '{"enabled": false, "tab": 9, "package": 34}'::jsonb, 'intfw_connection_save', '/settings/security/integrations', 'Updater / support centre connector, OFF by default; Draft -> Test fingerprint -> Enable.', 'package 1 central connector framework (12732)', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('connector_framework_central_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'integrations.framework',
          'gate', 'test_fingerprint', 'outbox', 'automation_event_outbox'),
        'Package 1 central connector framework: fingerprint gate in DB doors, complete delete, one outbox (migration 12732).');
