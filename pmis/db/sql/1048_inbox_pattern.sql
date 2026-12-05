-- 1048_inbox_pattern: one inbox pattern (list, preview, quick actions) for the notification inbox and the approvals. Whether the inbox shows the preview pane and whether the first item is selected on opening are set in Settings > Screens > Inbox pattern.
-- ui.features (the guarded setting) gains one section:
--   inbox_pattern {preview, auto_select, tasks, requests} - preview: true or false (default true, the notification inbox shows the preview pane); auto_select: true or false (default false, the first item is selected when a list opens); tasks: true or false (default false, My Work shows a preview pane of the selected task); requests: true or false (default true, the email and phone change requests show a preview pane).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base), so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/1048_inbox_pattern/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"inbox_pattern": {"preview": true, "auto_select": false, "tasks": false, "requests": true}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''inbox_pattern'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'inbox_pattern';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/inbox_pattern', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('preview', 'auto_select', 'tasks', 'requests') THEN errs := errs || public.reg_err_item('/sections/inbox_pattern/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/inbox_pattern/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"inbox_pattern"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/inbox_pattern' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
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
VALUES ('inbox_pattern_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section inbox_pattern added to ui.features'),
        'The inbox pattern (preview pane, first item selected) is configurable in Settings (migration 1048, contract 0.15.1048).');
