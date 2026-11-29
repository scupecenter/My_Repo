-- Similar-record warning while typing in a new register record. One section, similar_warning, of the guarded ui.features setting (Settings > Interface > Similar-record warning); each key is a switch, default on.
DO $$
DECLARE
  def text;
  seed_marker text := '"unsaved_guard": {';
  seed_add text := '"similar_warning": {"enabled": true, "min_chars": 4}, "unsaved_guard": {';
  list_marker text := '''unsaved_guard'', ';
  list_add text := '''unsaved_guard'', ''similar_warning'', ';
  block_marker text := E'  RETURN errs;\nEND';
  block_add text := $blk$  s := p_sections -> 'similar_warning';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/similar_warning', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'min_chars') THEN
          errs := errs || public.reg_err_item('/sections/similar_warning/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF (s -> 'enabled') IS NOT NULL AND jsonb_typeof(s -> 'enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/similar_warning/enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'min_chars') IS NOT NULL AND (jsonb_typeof(s -> 'min_chars') <> 'number' OR (s ->> 'min_chars') !~ '^[0-9]+$' OR (s ->> 'min_chars')::int NOT BETWEEN 2 AND 20) THEN
        errs := errs || public.reg_err_item('/sections/similar_warning/min_chars', 'invalid', 'A whole number from 2 to 20.'); END IF;
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"similar_warning"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no unsaved_guard section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''similar_warning''' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no closing RETURN to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('similar_warning_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section similar_warning added to ui.features'),
        'Similar-record warning while typing in a new register record (migration 1106).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
