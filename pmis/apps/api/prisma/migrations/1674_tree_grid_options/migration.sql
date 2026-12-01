-- 1674_tree_grid_options (work item V-2): the tree grid layout (region, site, tasks; Sites first) opens as set in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   tree_grid {expand, tasks} - how the tree opens (none, regions) and whether the sites expand into their tasks (defaults regions, true).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/1674_tree_grid_options/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"tree_grid": {"expand": "regions", "tasks": true}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''tree_grid''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'tree_grid';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/tree_grid', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('expand', 'tasks') THEN errs := errs || public.reg_err_item('/sections/tree_grid/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'expand' IS NOT NULL AND (jsonb_typeof(s -> 'expand') IS DISTINCT FROM 'string' OR (s ->> 'expand') NOT IN ('none', 'regions')) THEN
        errs := errs || public.reg_err_item('/sections/tree_grid/expand', 'invalid', 'none or regions.');
      END IF;
      IF s -> 'tasks' IS NOT NULL AND jsonb_typeof(s -> 'tasks') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/tree_grid/tasks', 'invalid', 'A boolean.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"tree_grid"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/tree_grid' IN def) = 0 THEN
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
VALUES ('tree_grid_options_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section tree_grid added to ui.features'),
        'The tree grid layout is configurable in Settings (migration 1674, V-2, contract 0.15.944).');
