-- 202701021611_field_first_options (work item UX-5): the phone layout (bottom tab bar, pull to refresh, one-hand shortcuts) is set in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   field_first {tab_bar, pull_refresh, one_hand} - three booleans, all off by default (the phone layout stays as it was until an administrator turns each on).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/202701021611_field_first_options/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"field_first": {"tab_bar": false, "pull_refresh": false, "one_hand": false}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''field_first''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'field_first';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/field_first', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('tab_bar', 'pull_refresh', 'one_hand') THEN errs := errs || public.reg_err_item('/sections/field_first/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'tab_bar' IS NOT NULL AND jsonb_typeof(s -> 'tab_bar') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_first/tab_bar', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'pull_refresh' IS NOT NULL AND jsonb_typeof(s -> 'pull_refresh') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_first/pull_refresh', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'one_hand' IS NOT NULL AND jsonb_typeof(s -> 'one_hand') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_first/one_hand', 'invalid', 'A boolean.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"field_first"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/field_first' IN def) = 0 THEN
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
VALUES ('field_first_options_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section field_first added to ui.features'),
        'The phone layout is configurable in Settings (migration 0946, UX-5, contract 0.15.946).');
