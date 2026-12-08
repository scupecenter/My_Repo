-- 0943_list_detail_options (work item V-3): the list and detail split view (Sites first) opens with the pane width and the first-row behaviour set in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   list_detail {width, open_first} - the width of the detail pane (narrow, medium, wide) and whether the first row opens by itself (defaults medium, false).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/0943_list_detail_options/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"list_detail": {"width": "medium", "open_first": false}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''list_detail''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'list_detail';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/list_detail', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('width', 'open_first') THEN errs := errs || public.reg_err_item('/sections/list_detail/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'width' IS NOT NULL AND (jsonb_typeof(s -> 'width') IS DISTINCT FROM 'string' OR (s ->> 'width') NOT IN ('narrow', 'medium', 'wide')) THEN
        errs := errs || public.reg_err_item('/sections/list_detail/width', 'invalid', 'narrow, medium or wide.');
      END IF;
      IF s -> 'open_first' IS NOT NULL AND jsonb_typeof(s -> 'open_first') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/list_detail/open_first', 'invalid', 'A boolean.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"list_detail"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/list_detail' IN def) = 0 THEN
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
VALUES ('list_detail_options_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section list_detail added to ui.features'),
        'The list and detail split view is configurable in Settings (migration 0943, V-3, contract 0.15.943).');
