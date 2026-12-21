-- 9996_inbound_webhook_api_keys: DIRECT-ACT-43 on the existing engines only.
-- Mirror: pmis/db/sql/9996_inbound_webhook_api_keys.sql (kept identical).
--
-- The inbound receiver (4084) and the generic integration framework (9991)
-- already exist; this migration joins them instead of building a parallel
-- engine: an inbound source may be linked to one framework connection
-- (auth_type webhook/api_key, secret sealed in the 9991 vault and never
-- returned), gains an allowed-events list, a body-size cap and a replay
-- window from Settings, and its API keys gain explicit scopes. Keys keep
-- the 4084 behaviour: shown once at creation, stored only as the sealed
-- envelope, expiry + immediate revoke, last-used stamp; a revoked or
-- expired key can now be deleted from Settings (audited). Activation is
-- admin data entry only: no server environment, no extra code.
-- Additive. SAFE TO REPEAT.

ALTER TABLE public.inbound_sources
  ADD COLUMN IF NOT EXISTS connection_key text,
  ADD COLUMN IF NOT EXISTS allowed_events text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS max_body_bytes integer NOT NULL DEFAULT 262144,
  ADD COLUMN IF NOT EXISTS replay_window_seconds integer NOT NULL DEFAULT 300;
ALTER TABLE public.inbound_keys
  ADD COLUMN IF NOT EXISTS scopes text[] NOT NULL DEFAULT ARRAY['inbound:push'],
  ADD COLUMN IF NOT EXISTS secret_key_id text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbound_sources_connection_key_fk') THEN
    ALTER TABLE public.inbound_sources
      ADD CONSTRAINT inbound_sources_connection_key_fk
      FOREIGN KEY (connection_key) REFERENCES public.intfw_connections (key)
      ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbound_sources_max_body_ck') THEN
    ALTER TABLE public.inbound_sources
      ADD CONSTRAINT inbound_sources_max_body_ck CHECK (max_body_bytes BETWEEN 1024 AND 1048576);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbound_sources_replay_ck') THEN
    ALTER TABLE public.inbound_sources
      ADD CONSTRAINT inbound_sources_replay_ck CHECK (replay_window_seconds BETWEEN 60 AND 900);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbound_keys_scopes_ck') THEN
    ALTER TABLE public.inbound_keys
      ADD CONSTRAINT inbound_keys_scopes_ck CHECK (
        cardinality(scopes) BETWEEN 1 AND 4
        AND scopes <@ ARRAY['inbound:push', 'inbound:files', 'inbound:test']);
  END IF;
END $$;

-- Admin save of the framework link + inbound limits for one source.
-- The linked connection must exist and be a webhook/api_key connection;
-- enabling stays on the existing source/connection switches.
CREATE OR REPLACE FUNCTION public.intfw_inbound_settings_save(p_source_id uuid,
  p_connection_key text, p_allowed_events text[], p_max_body_bytes integer,
  p_replay_window_seconds integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.inbound_sources%ROWTYPE; c public.intfw_connections%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_max_body_bytes NOT BETWEEN 1024 AND 1048576
     OR p_replay_window_seconds NOT BETWEEN 60 AND 900
     OR cardinality(COALESCE(p_allowed_events, '{}')) > 40
     OR EXISTS (SELECT 1 FROM unnest(COALESCE(p_allowed_events, '{}')) e
                WHERE e !~ '^[a-z][a-z0-9_.-]{1,80}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'allowed_events (max 40), max_body_bytes 1024..1048576 and replay_window_seconds 60..900 are required.'));
  END IF;
  IF p_connection_key IS NOT NULL THEN
    SELECT * INTO c FROM public.intfw_connections WHERE key = p_connection_key;
    IF c.id IS NULL OR c.auth_type NOT IN ('webhook', 'api_key') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'The linked connection must be an existing webhook or api_key connection.'));
    END IF;
  END IF;
  UPDATE public.inbound_sources SET
    connection_key = p_connection_key,
    allowed_events = COALESCE(p_allowed_events, '{}'),
    max_body_bytes = p_max_body_bytes,
    replay_window_seconds = p_replay_window_seconds,
    updated_at = now()
  WHERE id = p_source_id RETURNING * INTO s;
  IF s.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('intfw_inbound_settings_save', 'inbound_source', s.code, NULL,
    jsonb_build_object('connection_key', s.connection_key, 'allowed_events', s.allowed_events,
      'max_body_bytes', s.max_body_bytes, 'replay_window_seconds', s.replay_window_seconds),
    btrim(p_reason));
  RETURN jsonb_build_object('id', s.id, 'code', s.code, 'connection_key', s.connection_key,
    'allowed_events', s.allowed_events, 'max_body_bytes', s.max_body_bytes,
    'replay_window_seconds', s.replay_window_seconds, 'enabled', s.enabled);
END $$;

-- Admin update of one API key's scopes/expiry. The secret itself is never
-- read or returned here; rotation is create-new + revoke-old (4084).
CREATE OR REPLACE FUNCTION public.intfw_inbound_key_update(p_key_id text,
  p_scopes text[], p_expires_at timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k public.inbound_keys%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF cardinality(COALESCE(p_scopes, '{}')) NOT BETWEEN 1 AND 4
     OR NOT (p_scopes <@ ARRAY['inbound:push', 'inbound:files', 'inbound:test']) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'scopes must be a non-empty subset of inbound:push, inbound:files, inbound:test.'));
  END IF;
  UPDATE public.inbound_keys SET scopes = p_scopes, expires_at = p_expires_at
  WHERE key_id = p_key_id RETURNING * INTO k;
  IF k.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('intfw_inbound_key_update', 'inbound_key', k.key_id, NULL,
    jsonb_build_object('scopes', k.scopes, 'expires_at', k.expires_at, 'status', k.status),
    btrim(p_reason));
  RETURN jsonb_build_object('key_id', k.key_id, 'scopes', k.scopes,
    'expires_at', k.expires_at, 'status', k.status, 'last_used_at', k.last_used_at);
END $$;

-- Delete button: only a revoked or expired key can be deleted, audited.
CREATE OR REPLACE FUNCTION public.intfw_inbound_key_delete(p_key_id text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k public.inbound_keys%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO k FROM public.inbound_keys WHERE key_id = p_key_id FOR UPDATE;
  IF k.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF k.status = 'active' AND (k.expires_at IS NULL OR k.expires_at > now()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'Revoke the key before deleting it.'));
  END IF;
  DELETE FROM public.inbound_keys WHERE id = k.id;
  PERFORM public.ext_audit('intfw_inbound_key_delete', 'inbound_key', k.key_id, NULL,
    jsonb_build_object('status', k.status, 'expires_at', k.expires_at), btrim(p_reason));
  RETURN jsonb_build_object('key_id', k.key_id, 'deleted', true);
END $$;

-- Server-only receiver door: source settings + active, unexpired keys with
-- scopes. Proof mirrors 9991: an admin-settings editor, or the signed
-- ext_verify job (public receiver). Secret envelopes leave only to the API
-- for HMAC verification; they are never returned to a screen or logged.
CREATE OR REPLACE FUNCTION public.intfw_inbound_source_for(p_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.inbound_sources%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') NOT IN ('ext_verify', 'inbound_receive') THEN
      RAISE EXCEPTION 'permission denied: inbound keys are read only by a signed job'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  SELECT * INTO s FROM public.inbound_sources WHERE code = p_code;
  IF s.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'id', s.id, 'code', s.code, 'enabled', s.enabled AND s.archived_at IS NULL,
    'connection_key', s.connection_key,
    'connection_enabled', COALESCE((SELECT c.enabled FROM public.intfw_connections c
                                     WHERE c.key = s.connection_key), true),
    'allowed_events', s.allowed_events, 'max_body_bytes', s.max_body_bytes,
    'replay_window_seconds', s.replay_window_seconds, 'ip_allowlist', s.ip_allowlist,
    'keys', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', k.id, 'key_id', k.key_id, 'secret_enc', k.secret_enc,
        'scopes', k.scopes, 'expires_at', k.expires_at) ORDER BY k.created_at)
      FROM public.inbound_keys k
      WHERE k.source_id = s.id AND k.status = 'active'
        AND (k.expires_at IS NULL OR k.expires_at > now())), '[]'::jsonb));
END $$;

-- Last-used stamp after a verified push (signed job only).
CREATE OR REPLACE FUNCTION public.intfw_inbound_key_used(p_key_id text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') NOT IN ('ext_verify', 'inbound_receive') THEN
    RAISE EXCEPTION 'permission denied: inbound key use is stamped only by a signed job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.inbound_keys SET last_used_at = now() WHERE key_id = p_key_id;
END $$;

-- Overview with the framework link, limits and key scopes (secret never). The
-- 9421 System Admin gate and every field the earlier doors added stay: mode,
-- match_field and pending_proposals (4085), the pull fields (9433) and the
-- framework link/limits/scopes (9996) in one reader.
CREATE OR REPLACE FUNCTION public.inbound_overview_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- strict door rule (9421): the overview reads the sources, keys and request counts; System Admin or a delegate only
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT jsonb_build_object('sources', coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'code', s.code, 'label', s.label, 'register_key', s.register_key, 'record_type', s.record_type, 'site_id', s.site_id, 'field_map', s.field_map,
    'enabled', s.enabled, 'dry_run', s.dry_run, 'daily_cap', s.daily_cap, 'rate_per_min', s.rate_per_min, 'ip_allowlist', to_jsonb(s.ip_allowlist),
    'pull_url', s.pull_url, 'pull_interval_min', s.pull_interval_min, 'pull_last_at', s.pull_last_at, 'pull_token', s.pull_token_enc IS NOT NULL,
    'connection_key', s.connection_key, 'allowed_events', to_jsonb(s.allowed_events),
    'max_body_bytes', s.max_body_bytes, 'replay_window_seconds', s.replay_window_seconds,
    'archived', s.archived_at IS NOT NULL, 'rev', s.rev, 'mode', s.mode, 'match_field', s.match_field,
    'pending_proposals', (SELECT count(*) FROM public.inbound_proposals q WHERE q.source_id = s.id AND q.status = 'pending'),
    'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('key_id', k.key_id, 'status', k.status, 'scopes', to_jsonb(k.scopes), 'created_at', k.created_at, 'expires_at', k.expires_at, 'last_used_at', k.last_used_at) ORDER BY k.created_at), '[]'::jsonb)
               FROM public.inbound_keys k WHERE k.source_id = s.id),
    'today', (SELECT jsonb_build_object('accepted', count(*) FILTER (WHERE x.status = 'accepted'), 'dry_run', count(*) FILTER (WHERE x.status = 'dry_run'),
                'rejected', count(*) FILTER (WHERE x.status = 'rejected'), 'retry', count(*) FILTER (WHERE x.status IN ('retry', 'dead')))
                FROM public.inbound_requests x WHERE x.source_id = s.id AND x.received_at >= date_trunc('day', now()))
  ) ORDER BY s.code), '[]'::jsonb)) FROM public.inbound_sources s);
END $$;

-- Admin test-send material: source code + one active inbound:test key envelope.
-- The envelope goes only to the API to sign the test body; never to a screen.
CREATE OR REPLACE FUNCTION public.intfw_inbound_test_material(p_source_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.inbound_sources%ROWTYPE; k public.inbound_keys%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source_id;
  IF s.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO k FROM public.inbound_keys
   WHERE source_id = s.id AND status = 'active' AND 'inbound:test' = ANY(scopes)
     AND (expires_at IS NULL OR expires_at > now())
   ORDER BY created_at LIMIT 1;
  IF k.id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'No active key with the inbound:test scope. Create or rescope a key first.'));
  END IF;
  RETURN jsonb_build_object('code', s.code, 'key_id', k.key_id, 'secret_enc', k.secret_enc);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'intfw_inbound_settings_save(uuid,text,text[],integer,integer,text)',
      'intfw_inbound_key_update(text,text[],timestamptz,text)',
      'intfw_inbound_key_delete(text,text)',
      'intfw_inbound_source_for(text)',
      'intfw_inbound_key_used(text)',
      'intfw_inbound_test_material(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION
      intfw_inbound_settings_save(uuid, text, text[], integer, integer, text),
      intfw_inbound_key_update(text, text[], timestamptz, text),
      intfw_inbound_key_delete(text, text),
      intfw_inbound_source_for(text),
      intfw_inbound_key_used(text),
      intfw_inbound_test_material(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('inbound_webhook_api_keys_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'inbound_webhook_api_keys',
          'tables', jsonb_build_array('inbound_sources', 'inbound_keys', 'intfw_connections')),
        'Inbound webhook/API keys on the integration framework: linked connection, allowed events, body/replay limits, scoped keys (migration 9996).');
