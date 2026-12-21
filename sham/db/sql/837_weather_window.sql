-- 0837_weather_window: the weather and access window note (N-078). One additive change: the section "map" of the guarded ui.features setting
--   (Settings > Screens > Map) gains three keys: "weather_mode" ('off' by default; 'manual' = a note the office writes itself, nothing
--   leaves the server; 'forecast' = the field screen shows the days of its site from the server forecast cache of the weather overlay,
--   setting weather.config, migration 2770) and the manual note "weather_note_en" and "weather_note_ar" (at most 500 characters each).
--   A stored map section without the keys takes the seed values on read (the web merges the seed), like every section added later.
--   No table, no endpoint, no permission change, no external account or key, no call from the browser to a weather host.
--   The stored text of ui_features_seed() and ui_features_validate(jsonb) is patched IN PLACE and idempotently (never rebuilt from an old
--   base), so every section added by other migrations stays.
-- Mirror: db/sql/837_weather_window.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"center_lon": 13.2, "default_zoom": 6}';
  seed_add text := '"center_lon": 13.2, "default_zoom": 6, "weather_mode": "off", "weather_note_en": "", "weather_note_ar": ""}';
  keys_marker text := '''enabled'', ''tile_url'', ''min_zoom'', ''max_zoom'', ''attribution'', ''center_lat'', ''center_lon'', ''default_zoom''';
  keys_add text := '''enabled'', ''tile_url'', ''min_zoom'', ''max_zoom'', ''attribution'', ''center_lat'', ''center_lon'', ''default_zoom'', ''weather_mode'', ''weather_note_en'', ''weather_note_ar''';
  block_marker text := $m$        errs := errs || public.reg_err_item('/sections/map/default_zoom', 'invalid', 'A whole number from 0 to 19.'); END IF;$m$;
  block_add text := $blk$        errs := errs || public.reg_err_item('/sections/map/default_zoom', 'invalid', 'A whole number from 0 to 19.'); END IF;
      IF jsonb_typeof(s -> 'weather_mode') IS DISTINCT FROM 'string' OR (s ->> 'weather_mode') NOT IN ('off', 'manual', 'forecast') THEN
        errs := errs || public.reg_err_item('/sections/map/weather_mode', 'invalid', 'One of off, manual, forecast.'); END IF;
      IF jsonb_typeof(s -> 'weather_note_en') IS DISTINCT FROM 'string' OR char_length(s ->> 'weather_note_en') > 500 THEN
        errs := errs || public.reg_err_item('/sections/map/weather_note_en', 'invalid', 'Text of at most 500 characters.'); END IF;
      IF jsonb_typeof(s -> 'weather_note_ar') IS DISTINCT FROM 'string' OR char_length(s ->> 'weather_note_ar') > 500 THEN
        errs := errs || public.reg_err_item('/sections/map/weather_note_ar', 'invalid', 'Text of at most 500 characters.'); END IF;
      -- (the forecast itself is the server cache of the weather overlay, setting weather.config)$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"weather_mode"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no map section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/map/weather_mode' IN def) = 0 THEN
    IF position(keys_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no map key list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no map block end to patch'; END IF;
    EXECUTE replace(replace(def, keys_marker, keys_add), block_marker, block_add);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('weather_window_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section map gains the weather window keys', 'weather_mode', 'off'),
        'Weather and access window setting keys, off by default, with a manual note mode and Open-Meteo (migration 0837, contract 0.15.837).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
