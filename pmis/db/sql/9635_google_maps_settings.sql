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
-- map_google_key below, written only through admin_set_map_google_key (System Admin, step-up, reason, If-Match)
-- and read back only as {key_configured, version}.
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
  -- The version of the stored-key state, for If-Match on the write door. Clearing keeps the row
  -- (secret_enc = '') so the version only ever moves forward and a stale If-Match can never match again.
  version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid
);
ALTER TABLE public.map_google_key ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0;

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

-- Read: is a key stored, and the version of that state (the If-Match value for the write door)?
-- The key itself is never returned.
CREATE OR REPLACE FUNCTION public.map_google_key_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'map google key: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT secret_enc, version INTO v FROM public.map_google_key WHERE id = 1;
  RETURN jsonb_build_object('key_configured', coalesce(v.secret_enc, '') <> '', 'version', coalesce(v.version, 0));
END $$;

-- Server-side only: the encrypted key for the API process (the API decrypts it in memory; never sent to a browser).
CREATE OR REPLACE FUNCTION public.map_google_key_secret() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'map google key: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT nullif(secret_enc, '') INTO v FROM public.map_google_key WHERE id = 1;
  RETURN v;
END $$;

-- Write: System Admin only (never a delegate of admin.settings), with a fresh step-up, a reason and
-- If-Match on p_version (NULL = any version, the API still requires the header). p_secret_enc is the v1
-- envelope the API builds; the clear text never reaches the database. Clearing is refused while Google
-- Maps is switched on in ui.features (turn it off first) and keeps a tombstone row so the version moves
-- forward. The audit row carries only key_configured and version, never the key.
DROP FUNCTION IF EXISTS public.admin_set_map_google_key(text, boolean, text);
CREATE OR REPLACE FUNCTION public.admin_set_map_google_key(p_secret_enc text, p_clear boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb; google_on boolean; cur_version integer;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'map google key: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.map_google_key WHERE id = 1 FOR UPDATE;
  SELECT version INTO cur_version FROM public.map_google_key WHERE id = 1;
  cur_version := coalesce(cur_version, 0);
  IF p_version IS NOT NULL AND p_version <> cur_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.map_google_key_json();
  IF coalesce(p_clear, false) THEN
    SELECT coalesce((value -> 'sections' -> 'map' ->> 'google_enabled')::boolean, false) INTO google_on
      FROM public.settings WHERE key = 'ui.features';
    IF coalesce(google_on, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'Turn Google Maps off before removing its key.')));
    END IF;
    INSERT INTO public.map_google_key (id, secret_enc, version, updated_by) VALUES (1, '', cur_version + 1, public.app_actor())
    ON CONFLICT (id) DO UPDATE SET secret_enc = '', version = EXCLUDED.version, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
  ELSE
    IF p_secret_enc IS NULL OR p_secret_enc !~ '^v1:[A-Za-z0-9_-]{20,200}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'A key.')));
    END IF;
    INSERT INTO public.map_google_key (id, secret_enc, version, updated_by) VALUES (1, p_secret_enc, cur_version + 1, public.app_actor())
    ON CONFLICT (id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, version = EXCLUDED.version, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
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
  FOREACH f IN ARRAY ARRAY['map_google_key_json()', 'map_google_key_secret()', 'admin_set_map_google_key(text,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['map_google_key_json()', 'map_google_key_secret()', 'admin_set_map_google_key(text,boolean,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- GIS late binding (ISDP-08, migration 12308): lexicographic replay runs 12308 before
-- 9635, so its gis_* seed/validate patch is re-applied here, after the google markers
-- exist. Idempotent: on an install where 12308 already patched, this finds gis_enabled
-- in place and does nothing.
DO $$
DECLARE
  def text;
  seed_marker text := '"google_region": ""}';
  seed_add text := '"google_region": "", "gis_enabled": true, "gis_provider": "osm", "gis_layers_visible": ["networks", "sites", "tasks", "geofence", "field"], "gis_cluster_radius_px": 48, "gis_geofence_radius_m": 500, "gis_field_collection_enabled": true, "gis_offline_enabled": true, "gis_require_geofence": false, "gis_max_accuracy_m": 100, "gis_notify_on_collection": true, "gis_ai_draft_enabled": false, "gis_route_max_stops": 50}';
  list_marker text := '''google_region'') THEN';
  list_add text := '''google_region'', ''gis_enabled'', ''gis_provider'', ''gis_layers_visible'', ''gis_cluster_radius_px'', ''gis_geofence_radius_m'', ''gis_field_collection_enabled'', ''gis_offline_enabled'', ''gis_require_geofence'', ''gis_max_accuracy_m'', ''gis_notify_on_collection'', ''gis_ai_draft_enabled'', ''gis_route_max_stops'') THEN';
  block_marker text := '      IF jsonb_typeof(s -> ''default_zoom'') IS DISTINCT FROM ''number''';
  block_add text := $blk$      IF (s -> 'gis_enabled') IS NOT NULL AND jsonb_typeof(s -> 'gis_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_provider') IS NOT NULL AND (jsonb_typeof(s -> 'gis_provider') <> 'string' OR (s ->> 'gis_provider') NOT IN ('osm', 'google')) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_provider', 'invalid', 'osm or google.'); END IF;
      IF (s ->> 'gis_provider') = 'google' AND (s ->> 'google_enabled') IS DISTINCT FROM 'true' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_provider', 'invalid', 'Turn Google Maps on (with its admin key) to use it as the GIS provider.'); END IF;
      IF (s -> 'gis_layers_visible') IS NOT NULL AND (jsonb_typeof(s -> 'gis_layers_visible') <> 'array' OR jsonb_array_length(s -> 'gis_layers_visible') > 50 OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'gis_layers_visible') e WHERE jsonb_typeof(e) <> 'string' OR length(e #>> '{}') > 60)) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_layers_visible', 'invalid', 'A list of up to 50 layer codes.'); END IF;
      IF (s -> 'gis_cluster_radius_px') IS NOT NULL AND (jsonb_typeof(s -> 'gis_cluster_radius_px') <> 'number' OR (s ->> 'gis_cluster_radius_px') !~ '^[0-9]+$' OR (s ->> 'gis_cluster_radius_px')::integer > 200) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_cluster_radius_px', 'invalid', 'A whole number from 0 to 200.'); END IF;
      IF (s -> 'gis_geofence_radius_m') IS NOT NULL AND (jsonb_typeof(s -> 'gis_geofence_radius_m') <> 'number' OR (s ->> 'gis_geofence_radius_m') !~ '^[0-9]+$' OR (s ->> 'gis_geofence_radius_m')::integer NOT BETWEEN 10 AND 100000) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_geofence_radius_m', 'invalid', 'A whole number of metres from 10 to 100000.'); END IF;
      IF (s -> 'gis_field_collection_enabled') IS NOT NULL AND jsonb_typeof(s -> 'gis_field_collection_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_field_collection_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_offline_enabled') IS NOT NULL AND jsonb_typeof(s -> 'gis_offline_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_offline_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_require_geofence') IS NOT NULL AND jsonb_typeof(s -> 'gis_require_geofence') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_require_geofence', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_max_accuracy_m') IS NOT NULL AND (jsonb_typeof(s -> 'gis_max_accuracy_m') <> 'number' OR (s ->> 'gis_max_accuracy_m') !~ '^[0-9]+$' OR (s ->> 'gis_max_accuracy_m')::integer NOT BETWEEN 1 AND 10000) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_max_accuracy_m', 'invalid', 'A whole number of metres from 1 to 10000.'); END IF;
      IF (s -> 'gis_notify_on_collection') IS NOT NULL AND jsonb_typeof(s -> 'gis_notify_on_collection') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_notify_on_collection', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_ai_draft_enabled') IS NOT NULL AND jsonb_typeof(s -> 'gis_ai_draft_enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/map/gis_ai_draft_enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'gis_route_max_stops') IS NOT NULL AND (jsonb_typeof(s -> 'gis_route_max_stops') <> 'number' OR (s ->> 'gis_route_max_stops') !~ '^[0-9]+$' OR (s ->> 'gis_route_max_stops')::integer NOT BETWEEN 1 AND 200) THEN
        errs := errs || public.reg_err_item('/sections/map/gis_route_max_stops', 'invalid', 'A whole number from 1 to 200.'); END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"gis_enabled"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION '12308: ui_features_seed() has no google map seed to patch (migration 9635 first)'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/map/gis_enabled' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION '12308: ui_features_validate() has no google map key list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION '12308: ui_features_validate() has no map zoom check to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- Data reset classification (0152 coverage guard): map_google_key is a service
-- credential with no site data, so a project data reset KEEPS it (as the
-- header of this migration states). The plan stored text is patched in place
-- (first occurrence only) and idempotently; docs/ops/data-reset.md carries
-- the same decision row.
DO $$
DECLARE def text; anchor text; pos int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''map_google_key''' IN def) = 0 THEN
    anchor := CASE WHEN position('''import_column_mappings''' IN def) > 0
                   THEN '''import_column_mappings''' ELSE '''region_aliases''' END;
    pos := position(anchor IN def);
    IF pos = 0 THEN RAISE EXCEPTION '9635: data_reset_plan keep anchor not found'; END IF;
    def := substring(def, 1, pos + length(anchor) - 1) || ', ''map_google_key''' || substring(def, pos + length(anchor));
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.map_google_key TO pmis_reset_owner;
  END IF;
END $$;
