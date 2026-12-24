-- 99968_whatif_scenario_settings (contract 0.15.99968, item 80): the what-if
-- scenarios of the site timeline get their settings. Web only: a scenario is a
-- picture on the screen, nothing is saved and no API is called; this migration
-- only teaches ui.features the whatif section so an admin can govern it.
-- ui.features (Settings > Screens > Interface) gains one section:
--   whatif {enabled, max_delta_days, max_moves, show_float_impact}
--   enabled (true), max_delta_days 1..3650 (365: one move is clamped to this
--   many days either way), max_moves 1..50 (5: moves in one scenario),
--   show_float_impact (true: CPM float under the scenario next to the result).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and
-- idempotently (the 9956 pattern; 99968 sorts after 9956 and before the 9998
-- definer doors). No table, grant, permission or role change.
-- Mirror: db/sql/99968_whatif_scenario_settings.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  wi_seed text := '"whatif": {"enabled": true, "max_delta_days": 365, "max_moves": 5, "show_float_impact": true}, ';
  list_marker text := ''') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  wi_block text := $blk$  s := p_sections -> 'whatif';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/whatif', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'max_delta_days', 'max_moves', 'show_float_impact') THEN errs := errs || public.reg_err_item('/sections/whatif/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['enabled', 'show_float_impact'] LOOP
        IF s -> kk IS NOT NULL AND jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/whatif/' || kk, 'invalid', 'A boolean.');
        END IF;
      END LOOP;
      IF s -> 'max_delta_days' IS NOT NULL AND (jsonb_typeof(s -> 'max_delta_days') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'max_delta_days') ~ '^[0-9]{1,4}$' THEN (s ->> 'max_delta_days')::int NOT BETWEEN 1 AND 3650 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/whatif/max_delta_days', 'out_of_range', 'A whole number from 1 to 3650.');
      END IF;
      IF s -> 'max_moves' IS NOT NULL AND (jsonb_typeof(s -> 'max_moves') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'max_moves') ~ '^[0-9]{1,2}$' THEN (s ->> 'max_moves')::int NOT BETWEEN 1 AND 50 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/whatif/max_moves', 'out_of_range', 'A whole number from 1 to 50.');
      END IF;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"whatif"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, wi_seed || seed_marker);
    def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/whatif' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the section list tail was found % times', n; END IF;
    EXECUTE replace(def, list_marker, ''', ''whatif'') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')');
    def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  END IF;
  IF position('p_sections -> ''whatif''' IN def) = 0 THEN
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(def, block_marker, wi_block || block_marker);
    def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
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
