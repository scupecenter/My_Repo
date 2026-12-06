-- 0844_board_extras: board options (N-085). One additive change: the section "board" of the guarded ui.features setting (Settings > Screens > Interface):
--   `collapse_columns` (boolean, default true: a column can be folded, kept per person on the device), `column_totals` (boolean, default false: the total of the first
--   listed number field in each column header) `quick_add` (boolean, default false: a + in each column header opens a new record with that status) and `cover_image` (boolean, default false: the newest image of the record from the Media gallery on its card). No table, no
--   permission change. The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently (never rebuilt from an old base), so
--   every section added by other migrations stays.
-- Mirror: db/sql/844_board_extras.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"board": {"collapse_columns": true, "column_totals": false, "quick_add": false, "cover_image": false}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''board''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'board';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/board', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('collapse_columns', 'column_totals', 'quick_add', 'cover_image') THEN errs := errs || public.reg_err_item('/sections/board/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['collapse_columns', 'column_totals', 'quick_add', 'cover_image'] LOOP
        IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/board/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"collapse_columns"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/board' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('board_extras_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section board added to ui.features', 'collapse_columns', true, 'column_totals', false, 'quick_add', false, 'cover_image', false),
        'Board options setting section (migration 0844, contract 0.15.844).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
