-- An inline add row at the foot of the register grid. One section, grid_add_row, of the guarded ui.features setting (Settings > Interface > Add row in the grid); each key is a switch, default on.
DO $$
DECLARE
  def text;
  seed_marker text := '"unsaved_guard": {';
  seed_add text := '"grid_add_row": {"enabled": true}, "unsaved_guard": {';
  list_marker text := '''unsaved_guard'', ';
  list_add text := '''unsaved_guard'', ''grid_add_row'', ';
  block_marker text := E'  RETURN errs;\nEND';
  block_add text := $blk$  s := p_sections -> 'grid_add_row';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/grid_add_row', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk <> 'enabled' THEN
          errs := errs || public.reg_err_item('/sections/grid_add_row/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF (s -> 'enabled') IS NOT NULL AND jsonb_typeof(s -> 'enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/grid_add_row/enabled', 'invalid', 'true or false.'); END IF;
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"grid_add_row"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no unsaved_guard section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''grid_add_row''' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no closing RETURN to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('grid_add_row_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section grid_add_row added to ui.features'),
        'An inline add row at the foot of the register grid (migration 1107).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
