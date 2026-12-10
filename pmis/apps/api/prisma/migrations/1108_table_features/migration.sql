-- Table features. One section, table_features, of the guarded ui.features setting (Settings > Interface > Table features); each key is a switch, default on.
DO $$
DECLARE
  def text;
  seed_marker text := '"unsaved_guard": {';
  seed_add text := '"table_features": {"cond_format": true, "summary_row": true, "group_by": true, "export_selected": true, "copy_table": true}, "unsaved_guard": {';
  list_marker text := '''unsaved_guard'', ';
  list_add text := '''unsaved_guard'', ''table_features'', ';
  block_marker text := E'  RETURN errs;\nEND';
  block_add text := $blk$  s := p_sections -> 'table_features';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/table_features', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk <> 'cond_format' AND kk <> 'summary_row' AND kk <> 'group_by' AND kk <> 'export_selected' AND kk <> 'copy_table' THEN
          errs := errs || public.reg_err_item('/sections/table_features/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF (s -> 'cond_format') IS NOT NULL AND jsonb_typeof(s -> 'cond_format') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/table_features/cond_format', 'invalid', 'true or false.'); END IF;
      IF (s -> 'summary_row') IS NOT NULL AND jsonb_typeof(s -> 'summary_row') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/table_features/summary_row', 'invalid', 'true or false.'); END IF;
      IF (s -> 'group_by') IS NOT NULL AND jsonb_typeof(s -> 'group_by') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/table_features/group_by', 'invalid', 'true or false.'); END IF;
      IF (s -> 'export_selected') IS NOT NULL AND jsonb_typeof(s -> 'export_selected') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/table_features/export_selected', 'invalid', 'true or false.'); END IF;
      IF (s -> 'copy_table') IS NOT NULL AND jsonb_typeof(s -> 'copy_table') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/table_features/copy_table', 'invalid', 'true or false.'); END IF;
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"table_features"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no unsaved_guard section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''table_features''' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no closing RETURN to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('table_features_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section table_features added to ui.features'),
        'Table features (migration 1108).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
