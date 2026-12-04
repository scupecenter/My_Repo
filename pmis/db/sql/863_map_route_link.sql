-- 0863_map_route_link (contract 0.15.863, N-081): the route planner on the site map builds a map link from the picked sites. One additive change: the section "map" of the
--   guarded ui.features setting (Settings > Screens > Map) gains the key route_link_url, a link template with {points} (empty = the built-in default). A stored section without the
--   key stays valid. The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently (never rebuilt from an old base). No table, no grant.
-- Mirror: db/sql/863_map_route_link.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"default_zoom": 6}';
  seed_add text := '"default_zoom": 6, "route_link_url": ""}';
  key_marker text := '''center_lon'', ''default_zoom'') THEN';
  key_add text := '''center_lon'', ''default_zoom'', ''route_link_url'') THEN';
  block_marker text := '      IF jsonb_typeof(s -> ''default_zoom'') IS DISTINCT FROM ''number''';
  block_add text := $blk$      IF s ? 'route_link_url' AND (jsonb_typeof(s -> 'route_link_url') IS DISTINCT FROM 'string'
         OR ((s ->> 'route_link_url') <> '' AND ((s ->> 'route_link_url') !~ '^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~%/{}?=&,+:@!-]*)?$'
              OR char_length(s ->> 'route_link_url') > 200 OR (s ->> 'route_link_url') NOT LIKE '%{points}%'))) THEN
        errs := errs || public.reg_err_item('/sections/map/route_link_url', 'invalid', 'Empty, or an https address with {points}, such as https://www.google.com/maps/dir/{points}.');
      END IF;
$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('route_link_url' IN def) = 0 THEN
    n := (length(def) - length(replace(def, seed_marker, ''))) / length(seed_marker);
    IF n = 0 THEN
      seed_marker := '"weather_note_ar": ""}'; seed_add := '"weather_note_ar": "", "route_link_url": ""}';
      n := (length(def) - length(replace(def, seed_marker, ''))) / length(seed_marker);
    END IF;
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_seed(): the map seed anchor was found % times', n; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('route_link_url' IN def) = 0 THEN
    n := (length(def) - length(replace(def, key_marker, ''))) / length(key_marker);
    IF n = 0 THEN
      key_marker := '''weather_note_ar'') THEN'; key_add := '''weather_note_ar'', ''route_link_url'') THEN';
      n := (length(def) - length(replace(def, key_marker, ''))) / length(key_marker);
    END IF;
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the map key list was found % times', n; END IF;
    n := (length(def) - length(replace(def, block_marker, ''))) / length(block_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the default_zoom check was found % times', n; END IF;
    EXECUTE replace(replace(def, key_marker, key_add), block_marker, block_add || block_marker);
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
