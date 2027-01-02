-- 202701021635_import_undo_switch (work item DI-14, step 2 follow-up): the batch undo gets a switch in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   import_undo {enabled} - show the Undo action on the import batch screen (default true; off hides the action, the door itself is unchanged).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: db/sql/202701021635_import_undo_switch.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"import_undo": {"enabled": true}, ';
  list_marker text := '''panel'', ''data_hub'', ''map'', ''my_day''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''my_day'', ''import_undo''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'import_undo';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/import_undo', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/sections/import_undo/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'enabled' IS NOT NULL AND jsonb_typeof(s -> 'enabled') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/import_undo/enabled', 'invalid', 'A boolean.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('import_undo' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('import_undo' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('import_undo_switch_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section import_undo added to ui.features'),
        'The import batch undo has a switch in Settings (migration 1853, work item DI-14).');
