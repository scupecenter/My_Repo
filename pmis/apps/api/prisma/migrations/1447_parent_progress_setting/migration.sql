-- 1447_parent_progress_setting (LOCAL PLACEHOLDER NUMBER: renumber to the next free number at push time): ENG-13, parent and child progress roll-up.
--   One additive change: the section "parent_progress" of the guarded ui.features setting (Settings > Screens > Interface). OFF by default. Keys: enabled, tasks, records
--   (booleans). The roll-up is display only and never changes approval, state, SLA or Project Status. A stored value without the section takes the seed.
--   No table, no permission change, nothing public. The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently
--   (never rebuilt from an old base), so every section added by other migrations stays.
-- Mirror: db/sql/1447_parent_progress_setting.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"parent_progress": {"enabled": false, "tasks": true, "records": true}, ';
  list_marker text := '''panel'', ''data_hub''';
  list_add text := '''panel'', ''data_hub'', ''parent_progress''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'parent_progress';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/parent_progress', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'tasks', 'records') THEN errs := errs || public.reg_err_item('/sections/parent_progress/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['enabled', 'tasks', 'records'] LOOP
        IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/parent_progress/' || kk, CASE WHEN s -> kk IS NULL THEN 'required' ELSE 'invalid' END, 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"parent_progress"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/parent_progress' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('parent_progress_setting_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section parent_progress added to ui.features', 'enabled', false),
        'Parent and child progress roll-up setting, off by default (migration 1447, ENG-13).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
