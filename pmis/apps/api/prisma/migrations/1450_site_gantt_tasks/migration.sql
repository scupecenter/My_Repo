-- 1450_site_gantt_tasks: the task Gantt with dependencies and critical path on the site page (ENG-11, migration 1450): the two switches are in Settings > Screens
-- (ui.features, section site_gantt: tasks, critical_path; default OFF). Display only. ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and
-- idempotently (same mechanism as 1076); no owner, revoke or grant statement is needed or issued. Additive; no table or permission change.
-- Mirror: apps/api/prisma/migrations/1450_site_gantt_tasks/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"site_gantt": {"tasks": false, "critical_path": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''site_gantt'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'site_gantt';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/site_gantt', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('tasks', 'critical_path') THEN errs := errs || public.reg_err_item('/sections/site_gantt/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/site_gantt/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"site_gantt"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/site_gantt' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_gantt_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section site_gantt added to ui.features'),
        'Task Gantt with dependencies and critical path on the site page (ENG-11, migration 1450): the switches are in Settings > Screens, default off. Display only. (migration 1450, contract 0.15.1450).');
