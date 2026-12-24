-- 99979_connector_activation_framework (points 11-16, 2026-12-22): the unified
-- Zero-Code Activation Contract completed over the 9991 framework — connector
-- templates, Smoke Test Gate, connector health, webhook subscription
-- register/renewal state, credential/subscription expiry alerts, Teams/Zoom/
-- Google Meet scope proof + deauthorization + Meet import, and the Connect
-- admin policies (file size, retention, link previews, push notifications).
-- Nothing parallel: health/smoke ride intfw_connections (9991), subscriptions
-- are one register for every provider, Connect policies are one guarded
-- setting whose file-size/link-preview switches drive the existing
-- messaging.features / connect.features.link_previews doors, and alerts ride
-- integration_resilience_alert (99994) into the central notifications unit.
-- Mirror: apps/api/prisma/migrations/99979_connector_activation_framework/migration.sql
-- (byte-identical). Additive, SAFE TO REPEAT.

-- ------------------------------------------------------------- smoke/health
ALTER TABLE public.intfw_connections
  ADD COLUMN IF NOT EXISTS smoke_status text CHECK (smoke_status IN ('passed', 'failed', 'never')),
  ADD COLUMN IF NOT EXISTS smoke_at timestamptz,
  ADD COLUMN IF NOT EXISTS smoke_detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(smoke_detail) = 'object'),
  ADD COLUMN IF NOT EXISTS smoke_config_hash text,
  ADD COLUMN IF NOT EXISTS last_success_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS last_error_at timestamptz;
UPDATE public.intfw_connections SET smoke_status = 'never' WHERE smoke_status IS NULL;

-- ------------------------------------------- webhook subscription register
CREATE TABLE IF NOT EXISTS public.intfw_webhook_subscriptions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_key   text NOT NULL CHECK (connection_key ~ '^[a-z][a-z0-9_-]{1,60}$'),
  provider         text NOT NULL CHECK (char_length(btrim(provider)) BETWEEN 1 AND 80),
  resource         text NOT NULL CHECK (char_length(btrim(resource)) BETWEEN 1 AND 500),
  external_id      text,
  notification_url text CHECK (notification_url IS NULL OR notification_url ~ '^https://'),
  client_state_hash text CHECK (client_state_hash IS NULL OR client_state_hash ~ '^[0-9a-f]{64}$'),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'failed', 'deleted')),
  expires_at       timestamptz,
  last_renewed_at  timestamptz,
  last_error       text,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_key, resource)
);
CREATE INDEX IF NOT EXISTS intfw_webhook_subscriptions_expiry_idx
  ON public.intfw_webhook_subscriptions (status, expires_at);

-- --------------------------------------------- Google Meet imported events
CREATE TABLE IF NOT EXISTS public.google_meet_imported_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  google_event_id text NOT NULL UNIQUE,
  meet_code       text,
  join_url        text CHECK (join_url IS NULL OR join_url ~ '^https://meet\.google\.com/'),
  summary         text,
  starts_at       timestamptz,
  ends_at         timestamptz,
  organizer_email text,
  attendance      jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attendance) = 'array'),
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  synced_at       timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['intfw_webhook_subscriptions', 'google_meet_imported_events'] LOOP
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
ALTER TABLE public.intfw_webhook_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_webhook_subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_imported_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_imported_events FORCE ROW LEVEL SECURITY;

-- Public shape extended: smoke gate, health, deployment/template/expiry from
-- config — still never a secret or token.
CREATE OR REPLACE FUNCTION public.intfw_connection_json(c public.intfw_connections) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'key', c.key, 'provider', c.provider, 'display_name', c.display_name,
    'enabled', c.enabled, 'auth_type', c.auth_type, 'config', c.config,
    'deployment_mode', coalesce(c.config ->> 'deployment_mode', 'cloud'),
    'template_key', c.config ->> 'template_key',
    'secret_expires_at', c.config ->> 'secret_expires_at',
    'has_secret', c.secret_enc IS NOT NULL, 'secret_key_id', c.secret_key_id,
    'secret_rotated_at', c.secret_rotated_at,
    'oauth_connected', c.oauth_access_enc IS NOT NULL,
    'oauth_expires_at', c.oauth_expires_at, 'oauth_scope', c.oauth_scope,
    'oauth_connected_at', c.oauth_connected_at,
    'last_test_status', c.last_test_status, 'last_test_at', c.last_test_at,
    'last_test_detail', c.last_test_detail,
    'smoke_status', coalesce(c.smoke_status, 'never'), 'smoke_at', c.smoke_at,
    'smoke_detail', c.smoke_detail, 'smoke_config_hash', c.smoke_config_hash,
    'last_success_at', c.last_success_at,
    'last_error', c.last_error, 'last_error_at', c.last_error_at,
    'health_status', CASE
      WHEN NOT c.enabled THEN 'disabled'
      WHEN c.smoke_status = 'failed' OR c.last_test_status = 'auth_failed' THEN 'failed'
      WHEN c.last_error_at IS NOT NULL AND (c.last_success_at IS NULL OR c.last_error_at > c.last_success_at) THEN 'degraded'
      WHEN c.smoke_status = 'passed' OR c.last_test_status = 'ok' OR c.last_success_at IS NOT NULL THEN 'healthy'
      ELSE 'unknown' END,
    'version', c.version, 'updated_at', c.updated_at)
$$;

-- Adoption completed: slack, zoom and google_meet join the six main kinds on
-- the one framework (one vault, one health screen, one smoke gate), with the
-- full non-secret config allowlist of every kind preserved.
CREATE OR REPLACE FUNCTION public.intfw_ext_adopt(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ext record; cur public.intfw_connections%ROWTYPE; v_config jsonb; v_created boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'zoom', 'google_meet') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a main connector kind can be adopted.'));
  END IF;
  SELECT kind, enabled, config, secret_enc INTO ext
    FROM public.ext_integration_settings WHERE kind = p_key FOR UPDATE;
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
                     'secret_expires_at', 'webhook_notification_url')), '{}'::jsonb);
  INSERT INTO public.intfw_connections (key, provider, display_name, enabled, auth_type, config,
      secret_enc, secret_key_id, secret_rotated_at, smoke_status, created_by, updated_by)
  VALUES (p_key, p_key, p_key, ext.enabled,
      CASE WHEN ext.secret_enc IS NULL THEN 'none' ELSE 'api_key' END, v_config,
      ext.secret_enc,
      CASE WHEN ext.secret_enc LIKE 'v2:%' THEN split_part(ext.secret_enc, ':', 2)
           WHEN ext.secret_enc IS NOT NULL THEN 'legacy' END,
      CASE WHEN ext.secret_enc IS NOT NULL THEN now() END, 'never',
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

-- Smoke Test Gate record: the gate outcome, its checks and the exact config
-- hash it proved. A failed gate stamps health failed and alerts admins; a
-- passed gate stamps the last success. Activation reads this state.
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
    smoke_config_hash = p_config_hash,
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
      '/settings/integrations');
  END IF;
  RETURN public.intfw_connection_json(cur);
END $$;

-- Connector health screen data: state, last successful sync/test, recent
-- errors and the full event/audit trail for one connection.
CREATE OR REPLACE FUNCTION public.intfw_health_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  SELECT * INTO cur FROM public.intfw_connections WHERE key = p_key;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'connection', public.intfw_connection_json(cur),
    'subscriptions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'provider', s.provider, 'resource', s.resource,
        'external_id', s.external_id, 'notification_url', s.notification_url,
        'status', s.status, 'expires_at', s.expires_at,
        'last_renewed_at', s.last_renewed_at, 'last_error', s.last_error)
        ORDER BY s.resource)
      FROM public.intfw_webhook_subscriptions s WHERE s.connection_key = p_key), '[]'::jsonb),
    'events', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'event_type', e.event_type, 'status', e.status,
        'detail', e.detail, 'created_at', e.created_at) ORDER BY e.created_at DESC)
      FROM (SELECT ev.id, ev.event_type, ev.status, ev.detail, ev.created_at
            FROM public.intfw_events ev WHERE ev.connection_id = cur.id
            ORDER BY ev.created_at DESC LIMIT 50) e), '[]'::jsonb));
END $$;

-- Webhook subscription register: one row per connection+resource, upserted by
-- the provider registration/renewal calls; expiry drives renewal + alerts.
CREATE OR REPLACE FUNCTION public.intfw_subscription_upsert(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.intfw_webhook_subscriptions%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') NOT IN ('ext_verify', 'connector_maintenance') THEN
      RAISE EXCEPTION 'permission denied: subscriptions are written by an admin or the maintenance job'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
    PERFORM public.calc_require_reason(p_reason);
  END IF;
  INSERT INTO public.intfw_webhook_subscriptions (connection_key, provider, resource,
      external_id, notification_url, client_state_hash, status, expires_at,
      last_renewed_at, last_error, payload)
  VALUES (p_json ->> 'connection_key', p_json ->> 'provider', p_json ->> 'resource',
      NULLIF(p_json ->> 'external_id', ''), NULLIF(p_json ->> 'notification_url', ''),
      NULLIF(p_json ->> 'client_state_hash', ''),
      coalesce(NULLIF(p_json ->> 'status', ''), 'active'),
      NULLIF(p_json ->> 'expires_at', '')::timestamptz,
      CASE WHEN coalesce(NULLIF(p_json ->> 'status', ''), 'active') = 'active' THEN now() END,
      NULLIF(left(coalesce(p_json ->> 'last_error', ''), 500), ''),
      coalesce(p_json -> 'payload', '{}'::jsonb))
  ON CONFLICT (connection_key, resource) DO UPDATE SET
    provider = EXCLUDED.provider,
    external_id = coalesce(EXCLUDED.external_id, public.intfw_webhook_subscriptions.external_id),
    notification_url = coalesce(EXCLUDED.notification_url, public.intfw_webhook_subscriptions.notification_url),
    client_state_hash = coalesce(EXCLUDED.client_state_hash, public.intfw_webhook_subscriptions.client_state_hash),
    status = EXCLUDED.status,
    expires_at = coalesce(EXCLUDED.expires_at, public.intfw_webhook_subscriptions.expires_at),
    last_renewed_at = CASE WHEN EXCLUDED.status = 'active' THEN now()
                           ELSE public.intfw_webhook_subscriptions.last_renewed_at END,
    last_error = EXCLUDED.last_error,
    payload = EXCLUDED.payload,
    updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('intfw_subscription_upsert', 'intfw_webhook_subscription', row.id::text, NULL,
    jsonb_build_object('connection_key', row.connection_key, 'resource', row.resource,
      'status', row.status, 'expires_at', row.expires_at),
    left(coalesce(NULLIF(btrim(coalesce(p_reason, '')), ''), 'webhook subscription registered'), 2000));
  RETURN jsonb_build_object('id', row.id, 'connection_key', row.connection_key,
    'provider', row.provider, 'resource', row.resource, 'external_id', row.external_id,
    'status', row.status, 'expires_at', row.expires_at,
    'last_renewed_at', row.last_renewed_at, 'last_error', row.last_error);
END $$;

CREATE OR REPLACE FUNCTION public.intfw_subscriptions_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'connection_key', s.connection_key,
        'provider', s.provider, 'resource', s.resource, 'external_id', s.external_id,
        'notification_url', s.notification_url, 'status', s.status,
        'expires_at', s.expires_at, 'last_renewed_at', s.last_renewed_at,
        'last_error', s.last_error) ORDER BY s.expires_at NULLS LAST)
    FROM public.intfw_webhook_subscriptions s), '[]'::jsonb));
END $$;

-- Expiry watch: credentials (config.secret_expires_at), OAuth tokens and
-- webhook subscriptions expiring within 30 days (or already expired) alert
-- System Admins through the central notifications unit; returns the list.
CREATE OR REPLACE FUNCTION public.intfw_expiry_check(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb; n integer;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connector_maintenance' THEN
      RAISE EXCEPTION 'permission denied: expiry check runs as an admin or the maintenance job'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
    PERFORM public.calc_require_reason(p_reason);
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'expires_at'), '[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object('connection_key', c.key, 'kind', 'secret',
             'expires_at', c.config ->> 'secret_expires_at') AS x
      FROM public.intfw_connections c
     WHERE c.enabled AND c.config ->> 'secret_expires_at' IS NOT NULL
       AND (c.config ->> 'secret_expires_at')::timestamptz < now() + interval '30 days'
    UNION ALL
    SELECT jsonb_build_object('connection_key', c.key, 'kind', 'oauth_token',
             'expires_at', c.oauth_expires_at)
      FROM public.intfw_connections c
     WHERE c.enabled AND c.oauth_expires_at IS NOT NULL
       AND c.oauth_expires_at < now() + interval '30 days'
       AND c.oauth_refresh_enc IS NULL
    UNION ALL
    SELECT jsonb_build_object('connection_key', s.connection_key, 'kind', 'webhook_subscription',
             'resource', s.resource, 'expires_at', s.expires_at)
      FROM public.intfw_webhook_subscriptions s
     WHERE s.status = 'active' AND s.expires_at IS NOT NULL
       AND s.expires_at < now() + interval '30 days'
  ) q;
  n := jsonb_array_length(items);
  IF n > 0 THEN
    PERFORM public.integration_resilience_alert(
      'Connector credentials expiring: ' || n::text,
      'One or more connector secrets, tokens or webhook subscriptions expire within 30 days. Open Settings > Integrations to renew them.',
      '/settings/integrations');
  END IF;
  PERFORM public.ext_audit('intfw_expiry_check', 'intfw_connection', 'expiry', NULL,
    jsonb_build_object('expiring', n),
    left(coalesce(NULLIF(btrim(coalesce(p_reason, '')), ''), 'connector expiry check'), 2000));
  RETURN jsonb_build_object('expiring', n, 'items', items);
END $$;

-- Zoom app_deauthorized: the provider revoked the app — wipe the stored OAuth
-- token, switch the connector off, alert admins, audit. Nothing keeps working
-- on a revoked credential.
CREATE OR REPLACE FUNCTION public.zoom_deauthorized(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'zoom_inbound' THEN
    RAISE EXCEPTION 'permission denied: deauthorization is recorded by the signed Zoom webhook job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.zoom_oauth_tokens;
  DELETE FROM public.zoom_oauth_states;
  UPDATE public.ext_integration_settings SET enabled = false, updated_at = now() WHERE kind = 'zoom';
  UPDATE public.intfw_connections SET enabled = false,
    last_error = 'Zoom app deauthorized by the provider; reconnect in Settings.',
    last_error_at = now()
  WHERE key = 'zoom';
  PERFORM public.integration_resilience_alert(
    'Zoom deauthorized',
    'Zoom revoked this app authorization. The stored token was wiped and Zoom was switched off; reconnect it in Settings > Integrations.',
    '/settings/integrations');
  PERFORM public.ext_audit('zoom_deauthorized', 'ext_integration', 'zoom', NULL,
    jsonb_build_object('enabled', false), left(coalesce(p_reason, 'Zoom app deauthorized.'), 2000));
  RETURN jsonb_build_object('ok', true, 'deauthorized', true);
END $$;

-- Google Meet import/sync register: calendar events carrying a Meet link,
-- with attendance (response status per attendee), upserted by event id.
CREATE OR REPLACE FUNCTION public.google_meet_import_upsert(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.google_meet_imported_events%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.google_meet_imported_events (google_event_id, meet_code, join_url,
      summary, starts_at, ends_at, organizer_email, attendance, payload, synced_at)
  VALUES (p_json ->> 'google_event_id', NULLIF(p_json ->> 'meet_code', ''),
      NULLIF(p_json ->> 'join_url', ''), NULLIF(p_json ->> 'summary', ''),
      NULLIF(p_json ->> 'starts_at', '')::timestamptz,
      NULLIF(p_json ->> 'ends_at', '')::timestamptz,
      NULLIF(p_json ->> 'organizer_email', ''),
      coalesce(p_json -> 'attendance', '[]'::jsonb),
      coalesce(p_json -> 'payload', '{}'::jsonb), now())
  ON CONFLICT (google_event_id) DO UPDATE SET
    meet_code = EXCLUDED.meet_code, join_url = EXCLUDED.join_url,
    summary = EXCLUDED.summary, starts_at = EXCLUDED.starts_at,
    ends_at = EXCLUDED.ends_at, organizer_email = EXCLUDED.organizer_email,
    attendance = EXCLUDED.attendance, payload = EXCLUDED.payload,
    synced_at = now(), updated_at = now()
  RETURNING * INTO row;
  RETURN jsonb_build_object('id', row.id, 'google_event_id', row.google_event_id,
    'join_url', row.join_url, 'synced_at', row.synced_at);
END $$;

-- Google Meet OAuth callback save: the signed ext_verify job seals the
-- refresh-token envelope after the state proof; no person, no other write.
CREATE OR REPLACE FUNCTION public.google_meet_oauth_save(p_secret_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
    RAISE EXCEPTION 'permission denied: Meet OAuth tokens are stored only by the signed job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.ext_integration_settings SET secret_enc = p_secret_enc, updated_at = now()
  WHERE kind = 'google_meet' RETURNING * INTO cur;
  IF cur.kind IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('google_meet_oauth_connected', 'ext_integration', 'google_meet', NULL,
    jsonb_build_object('enabled', cur.enabled), left(coalesce(p_reason, 'Google Meet OAuth connected.'), 2000));
  RETURN jsonb_build_object('ok', true, 'connected', true, 'enabled', cur.enabled);
END $$;

CREATE OR REPLACE FUNCTION public.google_meet_imported_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'google_event_id', e.google_event_id,
        'meet_code', e.meet_code, 'join_url', e.join_url, 'summary', e.summary,
        'starts_at', e.starts_at, 'ends_at', e.ends_at,
        'organizer_email', e.organizer_email, 'attendance', e.attendance,
        'synced_at', e.synced_at) ORDER BY e.starts_at DESC NULLS LAST)
    FROM (SELECT * FROM public.google_meet_imported_events
          ORDER BY starts_at DESC NULLS LAST LIMIT 200) e), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------- Connect policies
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.policies',
  '{"max_file_mb": 25, "retention_days": 0, "link_previews": true, "push_notifications": true, "push_quiet_start": null, "push_quiet_end": null}'::jsonb,
  'Connect admin policies (99979): file size limit, message retention, link previews and push notifications. Changed only through admin_set_connect_policies.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_policies ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_policies_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_policies_delete ON public.settings;
CREATE TRIGGER b_settings_connect_policies BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.policies') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_policies_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.policies' OR NEW.key = 'connect.policies') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_policies_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.policies') EXECUTE FUNCTION public.settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.connect_policies() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"max_file_mb": 25, "retention_days": 0, "link_previews": true, "push_notifications": true, "push_quiet_start": null, "push_quiet_end": null}'::jsonb;
  out jsonb := d;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'connect.policies';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  IF jsonb_typeof(v -> 'max_file_mb') = 'number' AND (v ->> 'max_file_mb')::numeric BETWEEN 1 AND 100 THEN
    out := jsonb_set(out, ARRAY['max_file_mb'], v -> 'max_file_mb'); END IF;
  IF jsonb_typeof(v -> 'retention_days') = 'number' AND (v ->> 'retention_days')::numeric BETWEEN 0 AND 3650 THEN
    out := jsonb_set(out, ARRAY['retention_days'], v -> 'retention_days'); END IF;
  IF jsonb_typeof(v -> 'link_previews') = 'boolean' THEN
    out := jsonb_set(out, ARRAY['link_previews'], v -> 'link_previews'); END IF;
  IF jsonb_typeof(v -> 'push_notifications') = 'boolean' THEN
    out := jsonb_set(out, ARRAY['push_notifications'], v -> 'push_notifications'); END IF;
  IF v ->> 'push_quiet_start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    out := jsonb_set(out, ARRAY['push_quiet_start'], v -> 'push_quiet_start'); END IF;
  IF v ->> 'push_quiet_end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    out := jsonb_set(out, ARRAY['push_quiet_end'], v -> 'push_quiet_end'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_policies_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.policies';
  RETURN public.connect_policies() || jsonb_build_object(
    'version', public.settings_etag('connect.policies'),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- One admin write for the Connect policies; the file-size and link-preview
-- switches drive the existing enforced doors in the same transaction, so the
-- policy the admin sees is the policy the system enforces.
CREATE OR REPLACE FUNCTION public.admin_set_connect_policies(p_value jsonb, p_reason text,
  p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the Connect policies.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Send the Connect policies as an object.'));
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('max_file_mb','retention_days','link_previews','push_notifications','push_quiet_start','push_quiet_end')) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An unknown Connect policy was sent.'));
  END IF;
  IF p_value ? 'max_file_mb' AND (jsonb_typeof(p_value -> 'max_file_mb') <> 'number'
      OR (p_value ->> 'max_file_mb')::numeric NOT BETWEEN 1 AND 100) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'max_file_mb is 1 to 100.'));
  END IF;
  IF p_value ? 'retention_days' AND (jsonb_typeof(p_value -> 'retention_days') <> 'number'
      OR (p_value ->> 'retention_days')::numeric NOT BETWEEN 0 AND 3650) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'retention_days is 0 (keep forever) to 3650.'));
  END IF;
  cur := public.connect_policies_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  before := public.connect_policies();
  clean := before || p_value;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(),
    updated_at = clock_timestamp() WHERE key = 'connect.policies';
  IF clean ->> 'max_file_mb' IS DISTINCT FROM before ->> 'max_file_mb' THEN
    PERFORM public.admin_set_messaging_features(
      jsonb_build_object('max_attachment_size_mb', (clean ->> 'max_file_mb')::int), p_reason, NULL);
  END IF;
  IF clean ->> 'link_previews' IS DISTINCT FROM before ->> 'link_previews' THEN
    PERFORM public.admin_set_connect_link_previews(
      jsonb_build_object('enabled', (clean ->> 'link_previews')::boolean), p_reason, NULL);
  END IF;
  PERFORM public.log_audit_write('connect_policies_update', 'setting', 'connect.policies',
    before, clean, btrim(p_reason));
  RETURN public.connect_policies_state();
END $$;

-- Retention sweep: soft-delete Connect messages older than the admin-set
-- retention (0 = keep forever, the default). Audited with the count.
CREATE OR REPLACE FUNCTION public.connect_retention_sweep(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer; n integer;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connector_maintenance' THEN
      RAISE EXCEPTION 'permission denied: retention sweep runs as an admin or the maintenance job'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
    PERFORM public.calc_require_reason(p_reason);
  END IF;
  days := (public.connect_policies() ->> 'retention_days')::int;
  IF days IS NULL OR days <= 0 THEN
    RETURN jsonb_build_object('retention_days', coalesce(days, 0), 'deleted', 0);
  END IF;
  UPDATE public.messages SET deleted_at = clock_timestamp()
  WHERE deleted_at IS NULL AND created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('connect_retention_sweep', 'setting', 'connect.policies',
    NULL, jsonb_build_object('retention_days', days, 'deleted', n),
    left(coalesce(NULLIF(btrim(coalesce(p_reason, '')), ''), 'Connect retention sweep'), 2000));
  RETURN jsonb_build_object('retention_days', days, 'deleted', n);
END $$;

-- Central settings registry declaration (9659 pattern).
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('connect.policies', 'connect', 'object',
   '{"max_file_mb": 25, "retention_days": 0, "link_previews": true, "push_notifications": true}'::jsonb,
   'admin_set_connect_policies', '/settings/connect/advanced',
   'Connect admin policies: file size limit, message retention, link previews and push notifications (migration 99979).',
   'connector activation framework (99979)', now(), ARRAY['global'],
   '{"required_keys":["max_file_mb","retention_days","link_previews","push_notifications"]}'::jsonb,
   '{"control":"json","section":"connect/advanced","label_en":"Connect policies","label_ar":"سياسات Connect","order":113}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/connect/advanced","en":"Connect advanced settings screen","ar":"شاشة إعدادات Connect المتقدمة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Maintenance loop: subscription renewal watch, expiry alerts and the
-- Connect retention sweep, seeded ON (an admin can switch it off in
-- Settings > Logs > Scheduler); every action is audited/alerted above.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('connector_maintenance', 'Connector maintenance (webhook renewal, expiry alerts, Connect retention)',
        'صيانة الموصلات (تجديد webhook، تنبيهات الانتهاء، احتفاظ Connect)', 'hourly', true)
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['intfw_smoke_record(text,boolean,jsonb,text,text)',
      'intfw_health_json(text)', 'intfw_subscription_upsert(jsonb,text)',
      'intfw_subscriptions_json()', 'intfw_expiry_check(text)',
      'zoom_deauthorized(text)', 'google_meet_import_upsert(jsonb,text)', 'google_meet_oauth_save(text,text)',
      'google_meet_imported_json()', 'connect_policies()', 'connect_policies_state()',
      'admin_set_connect_policies(jsonb,text,integer)', 'connect_retention_sweep(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION intfw_smoke_record(text,boolean,jsonb,text,text),
      intfw_health_json(text), intfw_subscription_upsert(jsonb,text),
      intfw_subscriptions_json(), intfw_expiry_check(text),
      zoom_deauthorized(text), google_meet_import_upsert(jsonb,text), google_meet_oauth_save(text,text),
      google_meet_imported_json(), connect_policies(), connect_policies_state(),
      admin_set_connect_policies(jsonb,text,integer), connect_retention_sweep(text)
      TO pmis_app;
  END IF;
END $$;

-- Data-reset classification: subscription/import registers are organisation
-- records (KEEP, like intfw_connections); plan patched in place (9991 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''intfw_webhook_subscriptions''' IN def) = 0 THEN
    IF position('''region_aliases''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: region_aliases anchor was not found'; END IF;
    def := replace(def, '''region_aliases''',
      '''region_aliases'', ''intfw_webhook_subscriptions'', ''google_meet_imported_events''');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('connector_activation_framework_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99979,
          'tables', jsonb_build_array('intfw_webhook_subscriptions', 'google_meet_imported_events')),
        'Unified connector activation: templates, smoke gate, health, webhook subscriptions, expiry alerts, Connect policies (migration 99979).');
