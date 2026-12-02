-- Bulk approve, a count preview before bulk void and select all matching records. One section, bulk_entry, of the guarded ui.features setting (Settings > Interface > Bulk actions on records); each key is a switch, default on.
DO $$
DECLARE
  def text;
  seed_marker text := '"unsaved_guard": {';
  seed_add text := '"bulk_entry": {"approve_selected": true, "preview_counts": true, "select_matching": true}, "unsaved_guard": {';
  list_marker text := '''unsaved_guard'', ';
  list_add text := '''unsaved_guard'', ''bulk_entry'', ';
  block_marker text := E'  RETURN errs;\nEND';
  block_add text := $blk$  s := p_sections -> 'bulk_entry';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/bulk_entry', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk <> 'approve_selected' AND kk <> 'preview_counts' AND kk <> 'select_matching' THEN
          errs := errs || public.reg_err_item('/sections/bulk_entry/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF (s -> 'approve_selected') IS NOT NULL AND jsonb_typeof(s -> 'approve_selected') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/bulk_entry/approve_selected', 'invalid', 'true or false.'); END IF;
      IF (s -> 'preview_counts') IS NOT NULL AND jsonb_typeof(s -> 'preview_counts') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/bulk_entry/preview_counts', 'invalid', 'true or false.'); END IF;
      IF (s -> 'select_matching') IS NOT NULL AND jsonb_typeof(s -> 'select_matching') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/bulk_entry/select_matching', 'invalid', 'true or false.'); END IF;
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"bulk_entry"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no unsaved_guard section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''bulk_entry''' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no closing RETURN to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('bulk_entry_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section bulk_entry added to ui.features'),
        'Bulk approve, a count preview before bulk void and select all matching records (migration 1103).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
