-- 12760_maps_providers (packages 26 + 46): Google Maps, Nominatim, OSRM, Mapbox and HERE as
-- activation-only settings providers in the "maps" tab. OFF by default. The secret is sealed
-- (AES-256-GCM envelope built by the API, write-only, never returned, never in env). Saving any
-- config/secret/mapping disables the provider and invalidates the previous test; activation
-- requires a passed test whose fingerprint matches the saved config+secret hash. Delivery
-- outcomes are logged in maps_provider_deliveries (a log/DLQ register, not a queue) and emitted
-- exactly once through automation_event_outbox via automation_emit_event (the sole outbox).
-- Mirror: apps/api/prisma/migrations/12760_maps_providers/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.maps_provider_config (
  provider text PRIMARY KEY CHECK (provider IN ('google','nominatim','osrm','mapbox','here')),
  enabled boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  secret_enc text NOT NULL DEFAULT '',
  field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  conflict_policy text NOT NULL DEFAULT 'manual' CHECK (conflict_policy IN ('manual','provider_wins','local_wins')),
  fingerprint text NOT NULL DEFAULT '',
  test_status text CHECK (test_status IN ('passed','failed')),
  test_fingerprint text,
  tested_at timestamptz,
  version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS public.maps_provider_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL REFERENCES public.maps_provider_config(provider) ON DELETE CASCADE,
  external_id text NOT NULL,
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  mapped jsonb NOT NULL DEFAULT '{}'::jsonb,
  decision text NOT NULL DEFAULT 'apply' CHECK (decision IN ('apply','review')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (provider, external_id)
);
CREATE TABLE IF NOT EXISTS public.maps_provider_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  operation text NOT NULL,
  status text NOT NULL CHECK (status IN ('delivered','dlq')),
  attempts integer NOT NULL DEFAULT 0,
  http_status integer,
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS maps_provider_deliveries_provider_idx ON public.maps_provider_deliveries (provider, created_at DESC);

-- Seed every provider OFF (activation-only; nothing is called until tested + activated).
INSERT INTO public.maps_provider_config (provider, enabled, config) VALUES
  ('google', false, '{"region":"","language":"ar","features":{"geocoding":false,"places":false,"routing":false,"tiles":false}}'::jsonb),
  ('nominatim', false, '{"base_url":"https://nominatim.openstreetmap.org","language":"ar","country_codes":"","limit":10}'::jsonb),
  ('osrm', false, '{"base_url":"https://router.project-osrm.org","profile":"driving"}'::jsonb),
  ('mapbox', false, '{"language":"ar","country":"","profile":"driving"}'::jsonb),
  ('here', false, '{"language":"ar","country":"","transport_mode":"car"}'::jsonb)
ON CONFLICT (provider) DO NOTHING;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['maps_provider_config','maps_provider_links','maps_provider_deliveries'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_json(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO v FROM public.maps_provider_config WHERE provider = p_provider;
  IF NOT FOUND THEN RAISE EXCEPTION 'maps provider: unknown provider' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_build_object('provider', v.provider, 'enabled', v.enabled, 'config', v.config,
    'field_mapping', v.field_mapping, 'conflict_policy', v.conflict_policy,
    'has_secret', v.secret_enc <> '', 'fingerprint', v.fingerprint,
    'test_status', v.test_status, 'test_fingerprint', v.test_fingerprint,
    'tested_at', v.tested_at, 'version', v.version);
END $$;

CREATE OR REPLACE FUNCTION public.maps_providers_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.maps_provider_json(provider) ORDER BY provider)
    FROM public.maps_provider_config), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_secret(p_provider text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT nullif(secret_enc, '') INTO v FROM public.maps_provider_config WHERE provider = p_provider;
  RETURN v;
END $$;

-- Save: System Admin + step-up + reason + If-Match. Any edit disables and invalidates the test.
CREATE OR REPLACE FUNCTION public.maps_provider_save(p_provider text, p_config jsonb, p_secret_enc text,
  p_clear_secret boolean, p_field_mapping jsonb, p_conflict_policy text, p_fingerprint text,
  p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur integer; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'maps provider: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object'
     OR p_config::text ~* '"(api_key|secret|token|password)"\s*:' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/config', 'invalid', 'Config never carries a secret; use the sealed secret field.')));
  END IF;
  SELECT version INTO cur FROM public.maps_provider_config WHERE provider = p_provider FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'maps provider: unknown provider' USING ERRCODE = '22023'; END IF;
  IF p_version IS NOT NULL AND p_version <> cur THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.maps_provider_json(p_provider);
  UPDATE public.maps_provider_config SET
    enabled = false, config = p_config,
    secret_enc = CASE WHEN coalesce(p_clear_secret, false) THEN ''
                      WHEN p_secret_enc IS NOT NULL THEN p_secret_enc ELSE secret_enc END,
    field_mapping = coalesce(p_field_mapping, '{}'::jsonb),
    conflict_policy = coalesce(p_conflict_policy, 'manual'),
    fingerprint = p_fingerprint, test_status = NULL, test_fingerprint = NULL, tested_at = NULL,
    version = cur + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
  WHERE provider = p_provider;
  after := public.maps_provider_json(p_provider);
  PERFORM public.log_audit_write('maps_provider_save', 'setting', 'maps.provider.' || p_provider, before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_record_test(p_provider text, p_ok boolean, p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.maps_provider_config SET
    test_status = CASE WHEN p_ok THEN 'passed' ELSE 'failed' END,
    test_fingerprint = p_fingerprint, tested_at = clock_timestamp(),
    enabled = CASE WHEN p_ok THEN enabled ELSE false END
  WHERE provider = p_provider;
  RETURN public.maps_provider_json(p_provider);
END $$;

-- Activate only when the passed test fingerprint still matches the saved fingerprint.
CREATE OR REPLACE FUNCTION public.maps_provider_activate(p_provider text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'maps provider: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  SELECT * INTO v FROM public.maps_provider_config WHERE provider = p_provider FOR UPDATE;
  IF NOT FOUND OR v.test_status IS DISTINCT FROM 'passed' OR v.test_fingerprint IS DISTINCT FROM v.fingerprint THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/provider', 'invalid', 'Run a passing connection test on the exact saved config and secret first.')));
  END IF;
  UPDATE public.maps_provider_config SET enabled = true, version = version + 1,
    updated_at = clock_timestamp(), updated_by = public.app_actor() WHERE provider = p_provider;
  PERFORM public.automation_emit_event('maps', 'maps.provider.activated',
    jsonb_build_object('provider', p_provider), 'maps:' || p_provider || ':activated:' || v.fingerprint);
  RETURN public.maps_provider_json(p_provider);
END $$;

-- Full delete: links, delivery log and the config/secret row itself. Re-seeded OFF so the
-- catalogue stays complete; the deleted secret/config never resurfaces.
CREATE OR REPLACE FUNCTION public.maps_provider_delete(p_provider text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n_links integer; n_log integer;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'maps provider: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  DELETE FROM public.maps_provider_links WHERE provider = p_provider;
  GET DIAGNOSTICS n_links = ROW_COUNT;
  DELETE FROM public.maps_provider_deliveries WHERE provider = p_provider;
  GET DIAGNOSTICS n_log = ROW_COUNT;
  DELETE FROM public.maps_provider_config WHERE provider = p_provider;
  IF NOT FOUND THEN RAISE EXCEPTION 'maps provider: unknown provider' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.maps_provider_config (provider, enabled, config) VALUES (p_provider, false, '{}'::jsonb);
  PERFORM public.automation_emit_event('maps', 'maps.provider.deleted',
    jsonb_build_object('provider', p_provider, 'links_deleted', n_links, 'log_deleted', n_log),
    'maps:' || p_provider || ':deleted:' || clock_timestamp()::text);
  RETURN jsonb_build_object('provider', p_provider, 'deleted', true,
    'links_deleted', n_links, 'log_deleted', n_log, 'enabled', false, 'has_secret', false);
END $$;

-- Delivery log + sole-outbox emit, dedupe-keyed (idempotent per call subject).
CREATE OR REPLACE FUNCTION public.maps_provider_delivery_log(p_provider text, p_operation text,
  p_status text, p_attempts integer, p_http_status integer, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.maps_provider_deliveries (provider, operation, status, attempts, http_status, dedupe_key)
  VALUES (p_provider, p_operation, p_status, coalesce(p_attempts, 0), p_http_status, p_dedupe);
  PERFORM public.automation_emit_event('maps', 'maps.provider.' || p_status,
    jsonb_build_object('provider', p_provider, 'operation', p_operation, 'attempts', p_attempts, 'http_status', p_http_status),
    p_dedupe || ':' || p_status);
  RETURN jsonb_build_object('logged', true, 'status', p_status);
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_link_json(p_provider text, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO v FROM public.maps_provider_links WHERE provider = p_provider AND external_id = p_external_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('provider', v.provider, 'external_id', v.external_id, 'site_id', v.site_id, 'mapped', v.mapped, 'decision', v.decision);
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_link_apply(p_provider text, p_external_id text,
  p_site_id uuid, p_mapped jsonb, p_decision text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.maps_provider_links (provider, external_id, site_id, mapped, decision, created_by)
  VALUES (p_provider, p_external_id, p_site_id, coalesce(p_mapped, '{}'::jsonb), p_decision, public.app_actor())
  ON CONFLICT (provider, external_id) DO UPDATE SET site_id = EXCLUDED.site_id, mapped = EXCLUDED.mapped,
    decision = EXCLUDED.decision, updated_at = clock_timestamp();
  PERFORM public.automation_emit_event('maps', 'maps.provider.linked',
    jsonb_build_object('provider', p_provider, 'external_id', p_external_id, 'site_id', p_site_id, 'decision', p_decision),
    'maps:' || p_provider || ':link:' || p_external_id);
  RETURN jsonb_build_object('decision', p_decision, 'applied', p_decision = 'apply');
END $$;

CREATE OR REPLACE FUNCTION public.maps_provider_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'maps provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'provider', c.provider, 'enabled', c.enabled, 'has_secret', c.secret_enc <> '',
      'test_status', c.test_status, 'tested_at', c.tested_at,
      'delivered', (SELECT count(*) FROM public.maps_provider_deliveries d WHERE d.provider = c.provider AND d.status = 'delivered'),
      'dlq', (SELECT count(*) FROM public.maps_provider_deliveries d WHERE d.provider = c.provider AND d.status = 'dlq'),
      'links', (SELECT count(*) FROM public.maps_provider_links l WHERE l.provider = c.provider)
    ) ORDER BY c.provider) FROM public.maps_provider_config c), '[]'::jsonb));
END $$;

-- settings_registry: one OFF row per provider, maps tab, Arabic/English labels.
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
    'maps_provider_json(text)', 'maps_providers_json()', 'maps_provider_secret(text)',
    'maps_provider_save(text,jsonb,text,boolean,jsonb,text,text,text,integer)',
    'maps_provider_record_test(text,boolean,text)', 'maps_provider_activate(text)',
    'maps_provider_delete(text)', 'maps_provider_delivery_log(text,text,text,integer,integer,text)',
    'maps_provider_link_json(text,text)', 'maps_provider_link_apply(text,text,uuid,jsonb,text)',
    'maps_provider_report_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset: provider config is a service credential (KEEP, like map_google_key);
-- links/log are operational data classified with it so a reset never orphans the FK.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''maps_provider_config''' IN def) = 0 AND position('''map_google_key''' IN def) > 0 THEN
    EXECUTE replace(def, '''map_google_key''',
      '''map_google_key'', ''maps_provider_config'', ''maps_provider_links'', ''maps_provider_deliveries''');
  END IF;
END $$;
