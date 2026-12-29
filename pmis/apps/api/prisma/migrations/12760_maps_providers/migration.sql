-- 12760_maps_providers (packages 26 + 46): Google Maps, Nominatim, OSRM, Mapbox and HERE.
-- Centralized completion: catalogue = connector templates (code), connection/config/sealed
-- secret/test state = intfw_connections, site links = sync_links, delivery/DLQ outcomes =
-- automation_event_outbox only. No parallel maps tables remain: any rows created by an earlier
-- draft of this migration are migrated into the central tables, then the draft tables are
-- dropped. OFF by default (no row = OFF). Activation requires a passed, fingerprint-bound test
-- no older than 7 days. Delete removes the central row and never re-seeds it.
-- Mirror: apps/api/prisma/migrations/12760_maps_providers/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- Central link register accepts the maps systems (entity_type=site, real FK enforced by doors).
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.sync_links'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%system%erp%jira%' LIMIT 1;
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.sync_links DROP CONSTRAINT %I', c); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sync_links_system_check') THEN
    ALTER TABLE public.sync_links ADD CONSTRAINT sync_links_system_check
      CHECK (system IN ('erp','jira','maps_google','maps_nominatim','maps_osrm','maps_mapbox','maps_here'));
  END IF;
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.sync_events'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%system%erp%jira%' LIMIT 1;
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.sync_events DROP CONSTRAINT %I', c); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sync_events_system_check') THEN
    ALTER TABLE public.sync_events ADD CONSTRAINT sync_events_system_check
      CHECK (system IN ('erp','jira','maps_google','maps_nominatim','maps_osrm','maps_mapbox','maps_here'));
  END IF;
END $$;

-- Migrate any draft parallel rows into the central tables, then drop the draft tables.
DO $$
BEGIN
  IF to_regclass('public.maps_provider_config') IS NOT NULL THEN
    INSERT INTO public.intfw_connections
      (key, provider, display_name, enabled, auth_type, config, secret_enc, secret_key_id,
       secret_rotated_at, smoke_status, smoke_at, smoke_detail, smoke_config_hash,
       last_test_status, last_test_at, created_by, updated_by, created_at, updated_at)
    SELECT CASE provider WHEN 'google' THEN 'google_maps' ELSE provider END,
           CASE provider WHEN 'google' THEN 'google-maps' ELSE provider END,
           CASE provider WHEN 'google' THEN 'Google Maps' WHEN 'nominatim' THEN 'Nominatim (OpenStreetMap)'
                WHEN 'osrm' THEN 'OSRM routing' WHEN 'mapbox' THEN 'Mapbox' ELSE 'HERE Maps' END,
           enabled,
           CASE WHEN provider IN ('google','mapbox','here') THEN 'api_key' ELSE 'none' END,
           jsonb_build_object('template_key', CASE provider WHEN 'google' THEN 'google_maps' ELSE provider END,
             'maps', jsonb_build_object('provider', provider, 'config', config,
               'field_mapping', field_mapping, 'conflict_policy', conflict_policy,
               'fingerprint', fingerprint)) || config,
           nullif(secret_enc, ''), CASE WHEN secret_enc LIKE 'v2:%' THEN split_part(secret_enc, ':', 2)
                WHEN secret_enc <> '' THEN 'legacy' END,
           CASE WHEN secret_enc <> '' THEN updated_at END,
           coalesce(test_status, 'never'), tested_at, '{}'::jsonb, test_fingerprint,
           CASE test_status WHEN 'passed' THEN 'ok' WHEN 'failed' THEN 'provider_error' END,
           tested_at, updated_by, updated_by, updated_at, updated_at
      FROM public.maps_provider_config
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.maps_provider_links') IS NOT NULL THEN
    INSERT INTO public.sync_links
      (system, entity_type, local_id, external_id, direction, status, payload, created_by, created_at, updated_at, last_synced_at)
    SELECT 'maps_' || provider, 'site', site_id::text, external_id, 'inbound',
           CASE decision WHEN 'review' THEN 'conflict' ELSE 'synced' END,
           jsonb_build_object('mapped', mapped, 'decision', decision, 'provider', provider),
           created_by, created_at, updated_at, updated_at
      FROM public.maps_provider_links
    ON CONFLICT (system, external_id) DO NOTHING;
  END IF;
  IF to_regclass('public.maps_provider_deliveries') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key, status, attempts, result, created_at, updated_at, processed_at)
    SELECT left(dedupe_key || ':' || status, 240), 'maps', 'maps_provider_' || status,
           jsonb_build_object('maps_delivery', true, 'provider', provider, 'operation', operation,
             'status', status, 'attempts', attempts, 'http_status', http_status,
             'occurrence_key', left(dedupe_key || ':' || status, 240)),
           left(dedupe_key || ':' || status, 240),
           CASE status WHEN 'dlq' THEN 'dead' ELSE 'done' END, attempts,
           jsonb_build_object('migrated_from', 'maps_provider_deliveries'),
           created_at, created_at, created_at
      FROM public.maps_provider_deliveries
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
END $$;
DROP TABLE IF EXISTS public.maps_provider_links;
DROP TABLE IF EXISTS public.maps_provider_deliveries;
DROP TABLE IF EXISTS public.maps_provider_config;

CREATE OR REPLACE FUNCTION public.maps_template_key(p_provider text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_provider WHEN 'google' THEN 'google_maps' ELSE p_provider END $$;
CREATE OR REPLACE FUNCTION public.maps_provider_of_key(p_key text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_key WHEN 'google_maps' THEN 'google' ELSE p_key END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_json(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.intfw_connections%ROWTYPE; m jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider NOT IN ('google','nominatim','osrm','mapbox','here') THEN
    RAISE EXCEPTION 'maps provider: unknown provider' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.intfw_connections WHERE key = public.maps_template_key(p_provider);
  IF c.id IS NULL THEN
    RETURN jsonb_build_object('provider', p_provider, 'template_key', public.maps_template_key(p_provider),
      'enabled', false, 'config', '{}'::jsonb, 'field_mapping', '{}'::jsonb,
      'conflict_policy', 'manual', 'has_secret', false, 'fingerprint', '',
      'test_status', NULL, 'test_fingerprint', NULL, 'tested_at', NULL,
      'test_fresh', false, 'version', 0, 'exists', false);
  END IF;
  m := coalesce(c.config -> 'maps', '{}'::jsonb);
  RETURN jsonb_build_object('provider', p_provider, 'template_key', c.key,
    'enabled', c.enabled,
    'config', coalesce(m -> 'config', c.config - 'maps' - 'template_key'),
    'field_mapping', coalesce(m -> 'field_mapping', '{}'::jsonb),
    'conflict_policy', coalesce(m ->> 'conflict_policy', 'manual'),
    'has_secret', c.secret_enc IS NOT NULL,
    'fingerprint', coalesce(m ->> 'fingerprint', ''),
    'test_status', CASE c.smoke_status WHEN 'passed' THEN 'passed' WHEN 'failed' THEN 'failed' END,
    'test_fingerprint', c.smoke_config_hash, 'tested_at', c.smoke_at,
    'test_fresh', c.smoke_at IS NOT NULL AND c.smoke_at > clock_timestamp() - interval '7 days',
    'version', c.version, 'exists', true);
END $$;

CREATE OR REPLACE FUNCTION public.maps_providers_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_agg(public.maps_provider_json(p) ORDER BY ord)
    FROM unnest(ARRAY['google','nominatim','osrm','mapbox','here']) WITH ORDINALITY AS u(p, ord));
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_secret(p_provider text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT secret_enc INTO v FROM public.intfw_connections WHERE key = public.maps_template_key(p_provider);
  RETURN v;
END $$;

-- Save into intfw_connections. Any edit disables and invalidates the test.
CREATE OR REPLACE FUNCTION public.maps_provider_save(p_provider text, p_config jsonb, p_secret_enc text,
  p_clear_secret boolean, p_field_mapping jsonb, p_conflict_policy text, p_fingerprint text,
  p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE; before jsonb; v_key text := public.maps_template_key(p_provider);
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'maps provider: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_provider NOT IN ('google','nominatim','osrm','mapbox','here')
     OR p_config IS NULL OR jsonb_typeof(p_config) <> 'object'
     OR p_config::text ~* '"(api_key|secret|token|password|access_token)"\s*:' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/config', 'invalid', 'Config never carries a secret; use the sealed secret field.')));
  END IF;
  SELECT * INTO cur FROM public.intfw_connections WHERE key = v_key FOR UPDATE;
  IF cur.id IS NOT NULL AND p_version IS NOT NULL AND p_version <> cur.version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  before := public.maps_provider_json(p_provider);
  INSERT INTO public.intfw_connections
    (key, provider, display_name, enabled, auth_type, config, secret_enc, secret_key_id,
     secret_rotated_at, smoke_status, smoke_at, smoke_detail, smoke_config_hash,
     last_test_status, last_test_at, created_by, updated_by)
  VALUES (v_key,
    CASE p_provider WHEN 'google' THEN 'google-maps' ELSE p_provider END,
    CASE p_provider WHEN 'google' THEN 'Google Maps' WHEN 'nominatim' THEN 'Nominatim (OpenStreetMap)'
         WHEN 'osrm' THEN 'OSRM routing' WHEN 'mapbox' THEN 'Mapbox' ELSE 'HERE Maps' END,
    false, CASE WHEN p_provider IN ('google','mapbox','here') THEN 'api_key' ELSE 'none' END,
    jsonb_build_object('template_key', v_key, 'maps', jsonb_build_object(
      'provider', p_provider, 'config', p_config,
      'field_mapping', coalesce(p_field_mapping, '{}'::jsonb),
      'conflict_policy', coalesce(p_conflict_policy, 'manual'),
      'fingerprint', p_fingerprint)) || p_config,
    CASE WHEN coalesce(p_clear_secret, false) THEN NULL ELSE p_secret_enc END,
    CASE WHEN p_secret_enc LIKE 'v2:%' THEN split_part(p_secret_enc, ':', 2) WHEN p_secret_enc IS NOT NULL THEN 'legacy' END,
    CASE WHEN p_secret_enc IS NOT NULL THEN clock_timestamp() END,
    'never', NULL, '{}'::jsonb, NULL, NULL, NULL, public.app_actor(), public.app_actor())
  ON CONFLICT (key) DO UPDATE SET
    enabled = false,
    config = EXCLUDED.config,
    secret_enc = CASE WHEN coalesce(p_clear_secret, false) THEN NULL
                      WHEN p_secret_enc IS NOT NULL THEN p_secret_enc
                      ELSE public.intfw_connections.secret_enc END,
    secret_key_id = CASE WHEN coalesce(p_clear_secret, false) THEN NULL
                         WHEN p_secret_enc IS NOT NULL THEN EXCLUDED.secret_key_id
                         ELSE public.intfw_connections.secret_key_id END,
    secret_rotated_at = CASE WHEN p_secret_enc IS NOT NULL THEN clock_timestamp()
                             ELSE public.intfw_connections.secret_rotated_at END,
    smoke_status = 'never', smoke_at = NULL, smoke_detail = '{}'::jsonb, smoke_config_hash = NULL,
    last_test_status = NULL, last_test_at = NULL,
    updated_by = public.app_actor();
  PERFORM public.log_audit_write('maps_provider_save', 'setting', 'maps.provider.' || p_provider,
    before, public.maps_provider_json(p_provider), btrim(p_reason));
  PERFORM public.automation_emit_event('maps', 'maps_provider_saved',
    jsonb_build_object('provider', p_provider, 'occurrence_key', 'maps:' || p_provider || ':saved:' || p_fingerprint),
    'maps:' || p_provider || ':saved:' || p_fingerprint);
  RETURN public.maps_provider_json(p_provider);
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_record_test(p_provider text, p_ok boolean, p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.intfw_connections SET
    smoke_status = CASE WHEN p_ok THEN 'passed' ELSE 'failed' END,
    smoke_at = clock_timestamp(), smoke_config_hash = p_fingerprint,
    smoke_detail = jsonb_build_object('provider', p_provider),
    last_test_status = CASE WHEN p_ok THEN 'ok' ELSE 'provider_error' END,
    last_test_at = clock_timestamp(),
    last_success_at = CASE WHEN p_ok THEN clock_timestamp() ELSE last_success_at END,
    last_error = CASE WHEN p_ok THEN NULL ELSE 'maps connection test failed' END,
    last_error_at = CASE WHEN p_ok THEN last_error_at ELSE clock_timestamp() END,
    enabled = CASE WHEN p_ok THEN enabled ELSE false END,
    updated_by = public.app_actor()
  WHERE key = public.maps_template_key(p_provider);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.automation_emit_event('maps', 'maps_provider_tested',
    jsonb_build_object('provider', p_provider, 'ok', p_ok,
      'occurrence_key', 'maps:' || p_provider || ':tested:' || p_fingerprint || ':' || p_ok::text),
    'maps:' || p_provider || ':tested:' || p_fingerprint || ':' || p_ok::text);
  RETURN public.maps_provider_json(p_provider);
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_activate(p_provider text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.intfw_connections%ROWTYPE; fp text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'maps provider: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  SELECT * INTO c FROM public.intfw_connections WHERE key = public.maps_template_key(p_provider) FOR UPDATE;
  fp := c.config -> 'maps' ->> 'fingerprint';
  IF c.id IS NULL OR c.smoke_status IS DISTINCT FROM 'passed'
     OR c.smoke_config_hash IS DISTINCT FROM fp
     OR c.smoke_at IS NULL OR c.smoke_at <= clock_timestamp() - interval '7 days' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/provider', 'invalid', 'Run a passing connection test on the exact saved config and secret within the last 7 days first.')));
  END IF;
  UPDATE public.intfw_connections SET enabled = true, updated_by = public.app_actor() WHERE id = c.id;
  PERFORM public.automation_emit_event('maps', 'maps_provider_activated',
    jsonb_build_object('provider', p_provider, 'occurrence_key', 'maps:' || p_provider || ':activated:' || fp),
    'maps:' || p_provider || ':activated:' || fp);
  RETURN public.maps_provider_json(p_provider);
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_deactivate(p_provider text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'maps provider: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  UPDATE public.intfw_connections SET enabled = false, updated_by = public.app_actor()
   WHERE key = public.maps_template_key(p_provider);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.automation_emit_event('maps', 'maps_provider_deactivated',
    jsonb_build_object('provider', p_provider,
      'occurrence_key', 'maps:' || p_provider || ':deactivated:' || clock_timestamp()::text),
    'maps:' || p_provider || ':deactivated:' || clock_timestamp()::text);
  RETURN public.maps_provider_json(p_provider);
END $$;

-- Full delete, no re-seed: central connection, its sync links/events and its outbox
-- delivery rows are removed; absence of the row is the OFF/default state.
CREATE OR REPLACE FUNCTION public.maps_provider_delete(p_provider text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n_links integer; n_log integer; v_key text := public.maps_template_key(p_provider);
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'maps provider: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  DELETE FROM public.sync_events WHERE system = 'maps_' || p_provider;
  DELETE FROM public.sync_links WHERE system = 'maps_' || p_provider;
  GET DIAGNOSTICS n_links = ROW_COUNT;
  DELETE FROM public.automation_event_outbox
   WHERE source = 'maps' AND subject ->> 'provider' = p_provider;
  GET DIAGNOSTICS n_log = ROW_COUNT;
  DELETE FROM public.intfw_webhook_subscriptions WHERE connection_key = v_key;
  DELETE FROM public.intfw_connections WHERE key = v_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('provider', p_provider, 'deleted', true,
    'links_deleted', n_links, 'log_deleted', n_log, 'enabled', false,
    'has_secret', false, 'exists', false, 'version', 0);
END $$;

-- Delivery outcome = one automation_event_outbox row (done/dead), never a parallel log.
-- The subject carries provider/operation/status so the Report Center reader counts it.
CREATE OR REPLACE FUNCTION public.maps_provider_delivery_log(p_provider text, p_operation text,
  p_status text, p_attempts integer, p_http_status integer, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_key text := left(p_dedupe || ':' || p_status, 240);
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, result, processed_at)
  VALUES (v_key, 'maps', 'maps_provider_' || p_status,
    jsonb_build_object('maps_delivery', true, 'provider', p_provider, 'operation', p_operation,
      'status', p_status, 'attempts', coalesce(p_attempts, 0), 'http_status', p_http_status,
      'occurrence_key', v_key),
    v_key, CASE p_status WHEN 'dlq' THEN 'dead' ELSE 'done' END,
    coalesce(p_attempts, 0), jsonb_build_object('http_status', p_http_status), clock_timestamp())
  ON CONFLICT (dedupe_key) DO UPDATE SET
    status = EXCLUDED.status, attempts = EXCLUDED.attempts,
    result = EXCLUDED.result, processed_at = clock_timestamp(), updated_at = clock_timestamp();
  RETURN jsonb_build_object('logged', true, 'status', p_status, 'dedupe_key', v_key);
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_link_json(p_provider text, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.sync_links%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO v FROM public.sync_links WHERE system = 'maps_' || p_provider AND external_id = p_external_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('provider', p_provider, 'external_id', v.external_id,
    'site_id', v.local_id, 'mapped', coalesce(v.payload -> 'mapped', '{}'::jsonb),
    'decision', coalesce(v.payload ->> 'decision', 'apply'));
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_link_apply(p_provider text, p_external_id text,
  p_site_id uuid, p_mapped jsonb, p_decision text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site_id) THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.sync_links
    (system, entity_type, local_id, external_id, direction, status, payload, created_by, last_synced_at)
  VALUES ('maps_' || p_provider, 'site', p_site_id::text, p_external_id, 'inbound',
    CASE p_decision WHEN 'review' THEN 'conflict' ELSE 'synced' END,
    jsonb_build_object('mapped', coalesce(p_mapped, '{}'::jsonb), 'decision', p_decision, 'provider', p_provider),
    public.app_actor(), clock_timestamp())
  ON CONFLICT (system, external_id) DO UPDATE SET
    local_id = EXCLUDED.local_id, status = EXCLUDED.status, payload = EXCLUDED.payload,
    last_synced_at = clock_timestamp(), updated_at = clock_timestamp();
  PERFORM public.automation_emit_event('maps', 'maps_provider_linked',
    jsonb_build_object('provider', p_provider, 'external_id', p_external_id, 'site_id', p_site_id,
      'decision', p_decision, 'occurrence_key', 'maps:' || p_provider || ':link:' || p_external_id),
    'maps:' || p_provider || ':link:' || p_external_id);
  RETURN jsonb_build_object('decision', p_decision, 'applied', p_decision = 'apply');
END $$;

-- Report Center source: central connection state + outbox delivery counts + sync links.
CREATE OR REPLACE FUNCTION public.maps_provider_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('rows', coalesce((
    SELECT jsonb_agg(row ORDER BY ord) FROM (
      SELECT u.ord, jsonb_build_object(
        'provider', u.p, 'state', CASE WHEN coalesce(c.enabled, false) THEN 'active' ELSE 'off' END,
        'enabled', coalesce(c.enabled, false), 'exists', c.id IS NOT NULL,
        'has_secret', c.secret_enc IS NOT NULL,
        'test_status', CASE c.smoke_status WHEN 'passed' THEN 'passed' WHEN 'failed' THEN 'failed' END,
        'tested_at', c.smoke_at,
        'test_fresh', c.smoke_at IS NOT NULL AND c.smoke_at > clock_timestamp() - interval '7 days',
        'delivered', (SELECT count(*) FROM public.automation_event_outbox o
                       WHERE o.source = 'maps' AND o.subject ->> 'provider' = u.p
                         AND o.subject ->> 'status' = 'delivered'),
        'dlq', (SELECT count(*) FROM public.automation_event_outbox o
                 WHERE o.source = 'maps' AND o.subject ->> 'provider' = u.p
                   AND o.subject ->> 'status' = 'dlq'),
        'links', (SELECT count(*) FROM public.sync_links l WHERE l.system = 'maps_' || u.p),
        'last_outcome_at', (SELECT max(o.created_at) FROM public.automation_event_outbox o
                             WHERE o.source = 'maps' AND o.subject ->> 'provider' = u.p
                               AND o.subject ? 'maps_delivery')
      ) AS row
      FROM unnest(ARRAY['google','nominatim','osrm','mapbox','here']) WITH ORDINALITY AS u(p, ord)
      LEFT JOIN public.intfw_connections c ON c.key = public.maps_template_key(u.p)
    ) x), '[]'::jsonb));
END $$;

INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
  ('maps.provider.google', 'maps', 'object', '{"enabled":false}'::jsonb, 'maps_provider_save', '/settings/map', 'Google Maps provider (OFF until tested and activated).', 'maps providers 12760', now()),
  ('maps.provider.nominatim', 'maps', 'object', '{"enabled":false}'::jsonb, 'maps_provider_save', '/settings/map', 'Nominatim provider (OFF until tested and activated).', 'maps providers 12760', now()),
  ('maps.provider.osrm', 'maps', 'object', '{"enabled":false}'::jsonb, 'maps_provider_save', '/settings/map', 'OSRM routing provider (OFF until tested and activated).', 'maps providers 12760', now()),
  ('maps.provider.mapbox', 'maps', 'object', '{"enabled":false}'::jsonb, 'maps_provider_save', '/settings/map', 'Mapbox provider (OFF until tested and activated).', 'maps providers 12760', now()),
  ('maps.provider.here', 'maps', 'object', '{"enabled":false}'::jsonb, 'maps_provider_save', '/settings/map', 'HERE provider (OFF until tested and activated).', 'maps providers 12760', now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'editor') THEN
    UPDATE public.settings_registry SET editor = jsonb_build_object(
      'control', 'json', 'section', 'maps/providers', 'tab', 'maps',
      'label_en', CASE key WHEN 'maps.provider.google' THEN 'Google Maps'
                           WHEN 'maps.provider.nominatim' THEN 'Nominatim (OpenStreetMap)'
                           WHEN 'maps.provider.osrm' THEN 'OSRM routing'
                           WHEN 'maps.provider.mapbox' THEN 'Mapbox'
                           ELSE 'HERE Maps' END,
      'label_ar', CASE key WHEN 'maps.provider.google' THEN 'خرائط جوجل'
                           WHEN 'maps.provider.nominatim' THEN 'نوميناتيم (خرائط الشارع المفتوح)'
                           WHEN 'maps.provider.osrm' THEN 'التوجيه OSRM'
                           WHEN 'maps.provider.mapbox' THEN 'ماب بوكس'
                           ELSE 'خرائط هير' END)
    WHERE key LIKE 'maps.provider.%';
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'maps_template_key(text)', 'maps_provider_of_key(text)',
    'maps_provider_json(text)', 'maps_providers_json()', 'maps_provider_secret(text)',
    'maps_provider_save(text,jsonb,text,boolean,jsonb,text,text,text,integer)',
    'maps_provider_record_test(text,boolean,text)', 'maps_provider_activate(text)',
    'maps_provider_deactivate(text)', 'maps_provider_delete(text)',
    'maps_provider_delivery_log(text,text,text,integer,integer,text)',
    'maps_provider_link_json(text,text)', 'maps_provider_link_apply(text,text,uuid,jsonb,text)',
    'maps_provider_report_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
