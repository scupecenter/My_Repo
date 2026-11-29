-- 0846_field_nearest_sites: Field mode shows the distance to each site and lists the nearest first (N-099). One additive change: two optional keys in the section
--   "field_pwa" of ui.features (Settings > Screens > Field mode): `show_distance` (boolean, default true) and `distance_unit` ('km' or 'mi', default 'km').
--   The position of the device is read only when the person presses "Nearest first"; it is never stored or sent. A stored section without the keys stays valid and
--   takes the defaults. No table, no permission change. The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently
--   (never rebuilt from an old base), so every section added by other migrations stays.
-- Mirror: db/sql/846_field_nearest_sites.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"sync_seconds": 60}';
  seed_add text := '"sync_seconds": 60, "show_distance": true, "distance_unit": "km"}';
  list_marker text := '''max_photo_mb'', ''sync_seconds'')';
  list_add text := '''max_photo_mb'', ''sync_seconds'', ''show_distance'', ''distance_unit'')';
  block_marker text := E'      IF jsonb_typeof(s -> ''enabled'') IS DISTINCT FROM ''boolean'' THEN\n        errs := errs || public.reg_err_item(''/sections/field_pwa/enabled'', ''invalid'', ''true or false.''); END IF;';
  block_add text := $blk$      IF (s -> 'show_distance') IS NOT NULL AND jsonb_typeof(s -> 'show_distance') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/show_distance', 'invalid', 'true or false.'); END IF;
      IF (s -> 'distance_unit') IS NOT NULL AND (jsonb_typeof(s -> 'distance_unit') <> 'string' OR (s ->> 'distance_unit') NOT IN ('km', 'mi')) THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/distance_unit', 'invalid', 'km or mi.'); END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('show_distance' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('show_distance' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa key list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa switch check to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_nearest_sites_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'keys show_distance and distance_unit added to section field_pwa', 'show_distance', true, 'distance_unit', 'km'),
        'Field mode: distance to each site and nearest first (migration 0846, contract 0.15.846).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
