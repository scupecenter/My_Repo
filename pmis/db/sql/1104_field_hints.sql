-- Hint text under a field of a register form, set per field in Settings. One section, field_hints, of the guarded ui.features setting (Settings > Interface > Field hint text); each key is a switch, default on.
DO $$
DECLARE
  def text;
  seed_marker text := '"unsaved_guard": {';
  seed_add text := '"field_hints": {"enabled": true, "items": {}}, "unsaved_guard": {';
  list_marker text := '''unsaved_guard'', ';
  list_add text := '''unsaved_guard'', ''field_hints'', ';
  block_marker text := E'  RETURN errs;\nEND';
  block_add text := $blk$  s := p_sections -> 'field_hints';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/field_hints', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'items') THEN
          errs := errs || public.reg_err_item('/sections/field_hints/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF (s -> 'enabled') IS NOT NULL AND jsonb_typeof(s -> 'enabled') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_hints/enabled', 'invalid', 'true or false.'); END IF;
      IF (s -> 'items') IS NOT NULL THEN
        IF jsonb_typeof(s -> 'items') <> 'object' THEN
          errs := errs || public.reg_err_item('/sections/field_hints/items', 'invalid', 'An object of hints keyed by register.column.');
        ELSIF (SELECT count(*) FROM jsonb_object_keys(s -> 'items')) > 1000 THEN
          errs := errs || public.reg_err_item('/sections/field_hints/items', 'too_many', 'At most 1000 hints.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'items') LOOP
            IF kk !~ '^[a-z0-9_]{1,60}[.][a-z0-9_]{1,60}$' THEN
              errs := errs || public.reg_err_item('/sections/field_hints/items/' || kk, 'invalid', 'The key is register.column.');
            ELSIF jsonb_typeof(s -> 'items' -> kk) <> 'object'
              OR EXISTS (SELECT 1 FROM jsonb_object_keys(s -> 'items' -> kk) x WHERE x NOT IN ('en', 'ar'))
              OR EXISTS (SELECT 1 FROM jsonb_each(s -> 'items' -> kk) e WHERE jsonb_typeof(e.value) <> 'string' OR length(e.value #>> '{}') > 300) THEN
              errs := errs || public.reg_err_item('/sections/field_hints/items/' || kk, 'invalid', 'An object with en and ar text, at most 300 characters each.');
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"field_hints"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no unsaved_guard section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''field_hints''' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no closing RETURN to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_hints_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section field_hints added to ui.features'),
        'Hint text under a field of a register form, set per field in Settings (migration 1104).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
