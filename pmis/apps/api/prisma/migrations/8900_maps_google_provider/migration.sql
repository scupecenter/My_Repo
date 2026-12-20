-- 8900_maps_google_provider (contract 0.15.8900, MAPS-GOOGLE-PROVIDER): Google Maps as a second map provider next to the OpenStreetMap map. One additive change: the section "map"
--   of the guarded ui.features setting (Settings > Screens > Map) gains the key `google`, an object: the switch (OFF by default), the provider shown first when both are on, the
--   features (geocoding, places, routing, road tiles, satellite, Street View link, click to pin; every feature switch OFF by default, PLAN14-08, so the admin enables each paid feature on its own), the free or paid tier note, the monthly caps per feature (0 = no cap), the alert
--   percent, the hard stop and an optional country bias. A stored section without the key stays valid. The API key is NOT stored here: it is the sealed write-only key of migration 9635, entered in Settings and never returned; no server-environment key is used. The OpenStreetMap keys and their checks are untouched, so both providers stay live side by side.
--   The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently (never rebuilt from an old base). The inserts keep the
--   anchors of migration 9635 (which runs after this one on a fresh database) verbatim, so 9635 still finds its map seed and key list exactly once. No table, no grant, no permission key.
-- Mirror: db/sql/8900_maps_google_provider.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"route_link_url": ""}';
  seed_add text := '"google": {"enabled": false, "default_provider": "osm", "geocoding": false, "places": false, "routing": false, "road_tiles": false, "satellite": false, "street_view": false, "click_pin": false, "tier": "free", "cap_geocoding": 10000, "cap_places": 10000, "cap_routes": 10000, "cap_tiles": 100000, "alert_percent": 80, "hard_stop": true, "region": ""}, "route_link_url": ""}';
  -- Insert 'google' early in the map key list: 9635 (which runs after 8900 on a fresh database, and has
  -- already run on an existing one) anchors on 'weather_note_ar', 'route_link_url') and must keep matching.
  key_marker text := '''default_zoom'', ''weather_mode''';
  key_add text := '''default_zoom'', ''google'', ''weather_mode''';
  block_marker text := '      IF jsonb_typeof(s -> ''default_zoom'') IS DISTINCT FROM ''number''';
  block_add text := $blk$      IF s ? 'google' THEN
        IF jsonb_typeof(s -> 'google') <> 'object' THEN
          errs := errs || public.reg_err_item('/sections/map/google', 'invalid', 'An object.');
        ELSE
          FOR gk IN SELECT jsonb_object_keys(s -> 'google') LOOP
            IF gk NOT IN ('enabled', 'default_provider', 'geocoding', 'places', 'routing', 'road_tiles', 'satellite', 'street_view', 'click_pin', 'tier', 'cap_geocoding', 'cap_places', 'cap_routes', 'cap_tiles', 'alert_percent', 'hard_stop', 'region') THEN
              errs := errs || public.reg_err_item('/sections/map/google/' || gk, 'unknown_key', 'Unknown key.'); END IF;
          END LOOP;
          FOREACH gk IN ARRAY ARRAY['enabled', 'geocoding', 'places', 'routing', 'road_tiles', 'satellite', 'street_view', 'click_pin', 'hard_stop'] LOOP
            IF jsonb_typeof(s -> 'google' -> gk) IS DISTINCT FROM 'boolean' THEN
              errs := errs || public.reg_err_item('/sections/map/google/' || gk, 'invalid', 'true or false.'); END IF;
          END LOOP;
          IF coalesce(s -> 'google' ->> 'default_provider', '') NOT IN ('osm', 'google') THEN
            errs := errs || public.reg_err_item('/sections/map/google/default_provider', 'invalid', 'osm or google.'); END IF;
          IF coalesce(s -> 'google' ->> 'tier', '') NOT IN ('free', 'paid') THEN
            errs := errs || public.reg_err_item('/sections/map/google/tier', 'invalid', 'free or paid.'); END IF;
          FOREACH gk IN ARRAY ARRAY['cap_geocoding', 'cap_places', 'cap_routes', 'cap_tiles'] LOOP
            IF jsonb_typeof(s -> 'google' -> gk) IS DISTINCT FROM 'number' OR (s -> 'google' ->> gk) !~ '^[0-9]{1,9}$' THEN
              errs := errs || public.reg_err_item('/sections/map/google/' || gk, 'invalid', 'A whole number from 0 (no cap) to 999999999.'); END IF;
          END LOOP;
          IF jsonb_typeof(s -> 'google' -> 'alert_percent') IS DISTINCT FROM 'number' OR (s -> 'google' ->> 'alert_percent') !~ '^[0-9]{1,3}$'
             OR (s -> 'google' ->> 'alert_percent')::integer NOT BETWEEN 1 AND 100 THEN
            errs := errs || public.reg_err_item('/sections/map/google/alert_percent', 'invalid', 'A whole number from 1 to 100.'); END IF;
          IF jsonb_typeof(s -> 'google' -> 'region') IS DISTINCT FROM 'string' OR ((s -> 'google' ->> 'region') <> '' AND (s -> 'google' ->> 'region') !~ '^[A-Za-z]{2}$') THEN
            errs := errs || public.reg_err_item('/sections/map/google/region', 'invalid', 'Empty, or a two-letter country code such as LY.'); END IF;
        END IF;
      END IF;
$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"google"' IN def) = 0 THEN
    -- Fresh database: 8900 runs before 9635, so the map seed still ends at route_link_url and that anchor
    -- must survive for 9635. Existing database: 9635 already ran and the seed ends at google_region.
    IF position(seed_marker IN def) = 0 AND position('"google_region": ""}' IN def) > 0 THEN
      seed_marker := '"google_region": ""}';
      seed_add := replace(seed_add, ', "route_link_url": ""}', ', "google_region": ""}');
    END IF;
    n := (length(def) - length(replace(def, seed_marker, ''))) / length(seed_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_seed(): the map seed anchor was found % times', n; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/map/google/' IN def) = 0 THEN
    n := (length(def) - length(replace(def, key_marker, ''))) / length(key_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the map key list was found % times', n; END IF;
    n := (length(def) - length(replace(def, block_marker, ''))) / length(block_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the default_zoom check was found % times', n; END IF;
    def := replace(replace(def, key_marker, key_add), block_marker, block_add || block_marker);
    -- the loop variable gk is declared once next to the other variables of the function
    IF position('gk text;' IN def) = 0 THEN
      n := position('DECLARE' IN def);
      IF n = 0 THEN RAISE EXCEPTION 'ui_features_validate(): no DECLARE section'; END IF;
      def := substr(def, 1, n + 6) || E' gk text;' || substr(def, n + 7);
    END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
