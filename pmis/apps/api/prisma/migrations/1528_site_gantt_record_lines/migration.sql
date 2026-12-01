-- 1528_site_gantt_record_lines: item 28 (owner decision 13, 2026-12-01) - dependency lines between the register records of a site as an overlay on the site
-- Gantt, behind one switch: ui.features, section site_gantt gains the key record_lines (default OFF). Display only. ui_features_seed() and
-- ui_features_validate(jsonb) are patched IN PLACE and idempotently (same mechanism as 1458); no owner, revoke or grant statement is needed or issued.
-- Additive; no table or permission change. Mirror: apps/api/prisma/migrations/1528_site_gantt_record_lines/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_old text := '"site_gantt": {"tasks": false, "critical_path": false}';
  seed_new text := '"site_gantt": {"tasks": false, "critical_path": false, "record_lines": false}';
  key_old text := 'IF kk NOT IN (''tasks'', ''critical_path'') THEN errs := errs || public.reg_err_item(''/sections/site_gantt/''';
  key_new text := 'IF kk NOT IN (''tasks'', ''critical_path'', ''record_lines'') THEN errs := errs || public.reg_err_item(''/sections/site_gantt/''';
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"record_lines"' IN def) = 0 THEN
    IF position(seed_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no site_gantt section to patch'; END IF;
    EXECUTE replace(def, seed_old, seed_new);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('record_lines' IN def) = 0 THEN
    IF position(key_old IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no site_gantt key list to patch'; END IF;
    EXECUTE replace(def, key_old, key_new);
  END IF;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_gantt_record_lines_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'key record_lines added to ui.features section site_gantt'),
        'Register-record dependency lines on the site Gantt (item 28, migration 1528): one switch in Settings > Screens, default off. Display only. (migration 1528, contract 0.15.1528).');
