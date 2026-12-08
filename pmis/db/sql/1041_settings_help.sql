-- 1041_settings_help (work item SL-12): the short description and the where-used links on every Settings page are set in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   settings_help {descriptions, where_used} - two booleans, both default true: the one-line description under the section buttons and the list of screens that use the section.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/1041_settings_help/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"settings_help": {"descriptions": true, "where_used": true}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''settings_help''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'settings_help';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/settings_help', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('descriptions', 'where_used') THEN errs := errs || public.reg_err_item('/sections/settings_help/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'descriptions' IS NOT NULL AND jsonb_typeof(s -> 'descriptions') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/settings_help/descriptions', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'where_used' IS NOT NULL AND jsonb_typeof(s -> 'where_used') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/settings_help/where_used', 'invalid', 'A boolean.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"settings_help"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/settings_help' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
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

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_help_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section settings_help added to ui.features'),
        'Settings page descriptions and where-used links are configurable in Settings (migration 1041, SL-12, contract 0.15.1041).');
