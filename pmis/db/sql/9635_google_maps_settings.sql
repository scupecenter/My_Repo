-- 9635_google_maps_settings (contract 0.15.9635, audit gap #11): Google Maps as a settings option next to the self-hosted tiles.
-- Mirror: db/sql/9635_google_maps_settings.sql (kept byte-identical).
--
-- One additive change to the section "map" of the guarded ui.features setting (Settings > Screens > Map), OFF by default:
--   tile_source: 'self_hosted' | 'google' (the tile layer; self-hosted stays the default and keeps working as before)
--   google_enabled: false (the master switch for every Google Maps feature)
--   google_layer: 'roadmap' | 'satellite' (the Google tile layer)
--   geocoding_provider: 'none' | 'google' (address -> coordinates lookup through the server)
--   google_region: '' (two-letter country bias, empty = none)
-- A Google tile layer or Google geocoding needs google_enabled on. The API key itself is NEVER stored in ui.features
-- (GET /settings/ui-features is readable by every signed-in user): it lives encrypted in the single-row table
-- map_google_key below, written only through admin_set_map_google_key and read back only as {key_configured}.
-- The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently (never rebuilt
-- from an old base), so every section added by other migrations stays.
-- The browser never contacts Google: tiles and geocoding go through the server proxy (apps/api/src/maps), so the page
-- security policy is unchanged. No table of site data, no permission change, no role, no deploy, nothing public.
-- Data reset: KEEP (a service credential, no site data).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"route_link_url": ""}';
  seed_add text := '"route_link_url": "", "tile_source": "self_hosted", "google_enabled": false, "google_layer": "roadmap", "geocoding_provider": "none", "google_region": ""}';
  list_marker text := '''weather_note_ar'', ''route_link_url'') THEN';
  list_add text := '''weather_note_ar'', ''route_link_url'', ''tile_source'', ''google_enabled'', ''google_layer'', ''geocoding_provider'', ''google_region'') THEN';
  block_marker text := '      IF jsonb_typeof(s -> ''default_zoom'') IS DISTINCT FROM ''number''';
  block_add text := $blk$      IF jsonb_typeof(s -> 'tile_source') IS DISTINCT FROM 'string' OR (s ->> 'tile_source') NOT IN ('self_hosted', 'google') THEN
        errs := errs || public.reg_err_item('/sections/map/tile_source', 'invalid', 'self_hosted or google.');
      END IF;
      IF jsonb_typeof(s -> 'google_enabled') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/google_enabled', 'invalid', 'true or false.');
      END IF;
      IF jsonb_typeof(s -> 'google_layer') IS DISTINCT FROM 'string' OR (s ->> 'google_layer') NOT IN ('roadmap', 'satellite') THEN
        errs := errs || public.reg_err_item('/sections/map/google_layer', 'invalid', 'roadmap or satellite.');
      END IF;
      IF jsonb_typeof(s -> 'geocoding_provider') IS DISTINCT FROM 'string' OR (s ->> 'geocoding_provider') NOT IN ('none', 'google') THEN
        errs := errs || public.reg_err_item('/sections/map/geocoding_provider', 'invalid', 'none or google.');
      END IF;
      IF jsonb_typeof(s -> 'google_region') IS DISTINCT FROM 'string' OR ((s ->> 'google_region') <> '' AND (s ->> 'google_region') !~ '^[A-Za-z]{2}$') THEN
        errs := errs || public.reg_err_item('/sections/map/google_region', 'invalid', 'Empty, or a two-letter country code such as LY.');
      END IF;
      IF ((s ->> 'tile_source') = 'google' OR (s ->> 'geocoding_provider') = 'google') AND (s ->> 'google_enabled') IS DISTINCT FROM 'true' THEN
        errs := errs || public.reg_err_item('/sections/map/google_enabled', 'invalid', 'Turn Google Maps on to use a Google tile layer or Google geocoding.');
      END IF;
$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"tile_source"' IN def) = 0 THEN
    n := (length(def) - length(replace(def, seed_marker, ''))) / length(seed_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_seed(): the map seed anchor was found % times', n; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/map/tile_source' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the map key list was found % times', n; END IF;
    n := (length(def) - length(replace(def, block_marker, ''))) / length(block_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the default_zoom check was found % times', n; END IF;
    def := replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
    EXECUTE def;
  END IF;
END $$;

-- The Google Maps API key, one row: the encrypted envelope only (AES-256-GCM, built by the API from TOTP_ENC_KEY,
-- the same envelope as the outbound secrets). The clear text never reaches the database, a log or a response.
CREATE TABLE IF NOT EXISTS public.map_google_key (
  id smallint NOT NULL PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  secret_enc text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid
);

ALTER TABLE public.map_google_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.map_google_key FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS map_google_key_definer ON public.map_google_key;
CREATE POLICY map_google_key_definer ON public.map_google_key TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.map_google_key TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.map_google_key FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.map_google_key FROM sham_app;
  END IF;
END $$;

-- Read: is a key stored? The key itself is never returned.
CREATE OR REPLACE FUNCTION public.map_google_key_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'map google key: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('key_configured', EXISTS (SELECT 1 FROM public.map_google_key WHERE id = 1));
END $$;

-- Server-side only: the encrypted key for the API process (the API decrypts it in memory; never sent to a browser).
CREATE OR REPLACE FUNCTION public.map_google_key_secret() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'map google key: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT secret_enc INTO v FROM public.map_google_key WHERE id = 1;
  RETURN v;
END $$;

-- Write: System Admin or an all-regions delegate of admin.settings, with a reason. p_secret_enc is the v1 envelope
-- the API builds; the clear text never reaches the database. Clearing is refused while Google Maps is switched on
-- in ui.features (turn it off first). The audit row carries only key_configured, never the key.
CREATE OR REPLACE FUNCTION public.admin_set_map_google_key(p_secret_enc text, p_clear boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb; on boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  before := public.map_google_key_json();
  IF coalesce(p_clear, false) THEN
    SELECT coalesce((value -> 'sections' -> 'map' ->> 'google_enabled')::boolean, false) INTO on
      FROM public.settings WHERE key = 'ui.features';
    IF coalesce(on, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'Turn Google Maps off before removing its key.')));
    END IF;
    DELETE FROM public.map_google_key WHERE id = 1;
  ELSE
    IF p_secret_enc IS NULL OR p_secret_enc !~ '^v1:[A-Za-z0-9_-]{20,200}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'A key.')));
    END IF;
    INSERT INTO public.map_google_key (id, secret_enc, updated_by) VALUES (1, p_secret_enc, public.app_actor())
    ON CONFLICT (id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
  END IF;
  after := public.map_google_key_json();
  PERFORM public.log_audit_write('map_google_key_save', 'setting', 'map.google_key', before, after, btrim(p_reason));
  RETURN after;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('google_maps_settings_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section map gains the Google Maps tile layer, layer, geocoding provider and region; map_google_key stores the API key encrypted', 'tile_source', 'self_hosted', 'google_enabled', false),
        'Google Maps as a settings option (migration 9635, contract 0.15.9635).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['map_google_key_json()', 'map_google_key_secret()', 'admin_set_map_google_key(text,boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['map_google_key_json()', 'map_google_key_secret()', 'admin_set_map_google_key(text,boolean,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
