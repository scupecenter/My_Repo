-- 9994_maps_alternative_provider (contract 0.15.9994): one generic alternative maps provider
-- (geocoding, places, routes and tiles) next to the self-hosted tiles/OSM and the Google
-- settings option (9635). Mirror: db/sql/9994_maps_alternative_provider.sql (byte-identical).
--
-- The admin enters, from Settings > Screens > Map: a provider name, an https geocoding/places
-- base URL (Nominatim-compatible /search, /reverse, /lookup), an https route base URL
-- (OSRM-compatible /route/v1/driving/...), an https tile template with {z}/{x}/{y}, a monthly
-- cap with a hard stop, and an optional API key. The key lives only as the AES-256-GCM envelope
-- in secret_enc (built by the API, the same envelope as map_google_key); it is never returned,
-- logged or exported. Everything is OFF by default; enabling needs at least one service URL.
-- Calls go through this server only (the browser never contacts the provider), fail closed with
-- no silent fall-back to Google or OSM, and are counted in maps_alternative_usage under a row
-- lock; at the cap with the hard stop on, the door refuses before any external call and the
-- refused call is not counted. Clearing (delete) resets the row to the disabled empty state and
-- keeps the version moving forward. Data reset: KEEP (a service credential, no site data).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.map_alternative_provider (
  id smallint NOT NULL PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  provider_name text NOT NULL DEFAULT '',
  geocode_base_url text NOT NULL DEFAULT '',
  route_base_url text NOT NULL DEFAULT '',
  tile_url_template text NOT NULL DEFAULT '',
  cap_monthly integer NOT NULL DEFAULT 10000 CHECK (cap_monthly BETWEEN 0 AND 10000000),
  hard_stop boolean NOT NULL DEFAULT true,
  secret_enc text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid
);

CREATE TABLE IF NOT EXISTS public.maps_alternative_usage (
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  feature text NOT NULL CHECK (feature IN ('geocoding', 'places', 'routes', 'tiles')),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  PRIMARY KEY (month, feature)
);

ALTER TABLE public.map_alternative_provider ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.map_alternative_provider FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS map_alternative_provider_definer ON public.map_alternative_provider;
CREATE POLICY map_alternative_provider_definer ON public.map_alternative_provider TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.map_alternative_provider TO pmis_definer;

ALTER TABLE public.maps_alternative_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maps_alternative_usage FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS maps_alternative_usage_definer ON public.maps_alternative_usage;
CREATE POLICY maps_alternative_usage_definer ON public.maps_alternative_usage TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.maps_alternative_usage TO pmis_definer;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.map_alternative_provider, public.maps_alternative_usage FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.map_alternative_provider, public.maps_alternative_usage FROM sham_app;
  END IF;
END $$;

-- Read: the stored configuration without the key (key_configured only), plus this month's use.
CREATE OR REPLACE FUNCTION public.map_alternative_provider_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record; m text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM');
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'map alternative provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO v FROM public.map_alternative_provider WHERE id = 1;
  RETURN jsonb_build_object(
    'enabled', coalesce(v.enabled, false),
    'provider_name', coalesce(v.provider_name, ''),
    'geocode_base_url', coalesce(v.geocode_base_url, ''),
    'route_base_url', coalesce(v.route_base_url, ''),
    'tile_url_template', coalesce(v.tile_url_template, ''),
    'cap_monthly', coalesce(v.cap_monthly, 10000),
    'hard_stop', coalesce(v.hard_stop, true),
    'key_configured', coalesce(v.secret_enc, '') <> '',
    'version', coalesce(v.version, 0),
    'month', m,
    'used_this_month', coalesce((SELECT sum(used) FROM public.maps_alternative_usage WHERE month = m), 0));
END $$;

-- Server-side only: the encrypted key for the API process (decrypted in memory; never to a browser).
CREATE OR REPLACE FUNCTION public.map_alternative_provider_secret() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'map alternative provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT nullif(secret_enc, '') INTO v FROM public.map_alternative_provider WHERE id = 1;
  RETURN v;
END $$;

-- Write: System Admin only (never a delegate), fresh step-up, reason and If-Match on p_version.
-- p_clear resets everything (disable + delete URLs and key). A null p_secret_enc keeps the stored
-- key; p_clear_key removes only the key. The audit row never carries the key.
CREATE OR REPLACE FUNCTION public.admin_set_map_alternative_provider(
  p_enabled boolean, p_provider_name text, p_geocode_base_url text, p_route_base_url text,
  p_tile_url_template text, p_cap_monthly integer, p_hard_stop boolean,
  p_secret_enc text, p_clear_key boolean, p_clear boolean, p_reason text,
  p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb; cur_version integer; cur_secret text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'map alternative provider: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.map_alternative_provider WHERE id = 1 FOR UPDATE;
  SELECT version, secret_enc INTO cur_version, cur_secret FROM public.map_alternative_provider WHERE id = 1;
  cur_version := coalesce(cur_version, 0);
  IF p_version IS NOT NULL AND p_version <> cur_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.map_alternative_provider_json();
  IF coalesce(p_clear, false) THEN
    INSERT INTO public.map_alternative_provider (id, enabled, provider_name, geocode_base_url, route_base_url, tile_url_template, cap_monthly, hard_stop, secret_enc, version, updated_by)
    VALUES (1, false, '', '', '', '', 10000, true, '', cur_version + 1, public.app_actor())
    ON CONFLICT (id) DO UPDATE SET enabled = false, provider_name = '', geocode_base_url = '', route_base_url = '',
      tile_url_template = '', cap_monthly = 10000, hard_stop = true, secret_enc = '',
      version = EXCLUDED.version, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
  ELSE
    IF p_secret_enc IS NOT NULL AND p_secret_enc !~ '^v1:[A-Za-z0-9_-]{20,400}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'A key.')));
    END IF;
    IF coalesce(p_enabled, false)
       AND coalesce(btrim(p_geocode_base_url), '') = '' AND coalesce(btrim(p_route_base_url), '') = ''
       AND coalesce(btrim(p_tile_url_template), '') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'Enter at least one service address before enabling the alternative provider.')));
    END IF;
    INSERT INTO public.map_alternative_provider (id, enabled, provider_name, geocode_base_url, route_base_url, tile_url_template, cap_monthly, hard_stop, secret_enc, version, updated_by)
    VALUES (1, coalesce(p_enabled, false), coalesce(btrim(p_provider_name), ''), coalesce(btrim(p_geocode_base_url), ''),
      coalesce(btrim(p_route_base_url), ''), coalesce(btrim(p_tile_url_template), ''),
      coalesce(p_cap_monthly, 10000), coalesce(p_hard_stop, true),
      CASE WHEN coalesce(p_clear_key, false) THEN '' ELSE coalesce(p_secret_enc, coalesce(cur_secret, '')) END,
      cur_version + 1, public.app_actor())
    ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, provider_name = EXCLUDED.provider_name,
      geocode_base_url = EXCLUDED.geocode_base_url, route_base_url = EXCLUDED.route_base_url,
      tile_url_template = EXCLUDED.tile_url_template, cap_monthly = EXCLUDED.cap_monthly,
      hard_stop = EXCLUDED.hard_stop, secret_enc = EXCLUDED.secret_enc,
      version = EXCLUDED.version, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
  END IF;
  after := public.map_alternative_provider_json();
  PERFORM public.log_audit_write('map_alternative_provider_save', 'setting', 'map.alternative_provider', before, after, btrim(p_reason));
  RETURN after;
END $$;

-- Count one external call: the cap and hard stop are read from the stored configuration itself,
-- under the configuration row lock, so a caller can never pass a policy of its own. A refused
-- call (disabled, or at the cap with the hard stop on) is not counted.
CREATE OR REPLACE FUNCTION public.maps_alternative_usage_add(p_feature text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record; m text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM'); total integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'map alternative provider: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_feature NOT IN ('geocoding', 'places', 'routes', 'tiles') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/feature', 'invalid', 'geocoding, places, routes or tiles.')));
  END IF;
  SELECT * INTO v FROM public.map_alternative_provider WHERE id = 1 FOR UPDATE;
  IF NOT coalesce(v.enabled, false) THEN
    RETURN jsonb_build_object('allowed', false, 'used', 0, 'cap', coalesce(v.cap_monthly, 10000));
  END IF;
  SELECT coalesce(sum(used), 0) INTO total FROM public.maps_alternative_usage WHERE month = m;
  IF coalesce(v.hard_stop, true) AND coalesce(v.cap_monthly, 10000) > 0 AND total >= v.cap_monthly THEN
    RETURN jsonb_build_object('allowed', false, 'used', total, 'cap', v.cap_monthly);
  END IF;
  INSERT INTO public.maps_alternative_usage (month, feature, used) VALUES (m, p_feature, 1)
  ON CONFLICT (month, feature) DO UPDATE SET used = public.maps_alternative_usage.used + 1;
  RETURN jsonb_build_object('allowed', true, 'used', total + 1, 'cap', coalesce(v.cap_monthly, 10000));
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('maps_alternative_provider_applied', 'workflow', NULL,
        jsonb_build_object('provider', 'one generic alternative maps provider (geocoding, places, routes, tiles), off by default, sealed key, monthly cap with hard stop', 'enabled', false),
        'Alternative maps provider as a settings option (migration 9994, contract 0.15.9994).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['map_alternative_provider_json()', 'map_alternative_provider_secret()',
    'admin_set_map_alternative_provider(boolean,text,text,text,text,integer,boolean,text,boolean,boolean,text,integer)',
    'maps_alternative_usage_add(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['map_alternative_provider_json()', 'map_alternative_provider_secret()',
      'admin_set_map_alternative_provider(boolean,text,text,text,text,integer,boolean,text,boolean,boolean,text,integer)',
      'maps_alternative_usage_add(text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
