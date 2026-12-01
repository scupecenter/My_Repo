-- 1411_grid_groups: row grouping on the register grid (XL-7 batch g2, migration 1411): the switch is Settings > Screens > Tables
-- (ui.features, section grid_groups: enabled; default OFF). Display only. ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and
-- idempotently (same mechanism as 1373); no owner, revoke or grant statement is needed or issued. Additive; no table or permission change.
-- Mirror: apps/api/prisma/migrations/1411_grid_groups/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"grid_menus": {';
  seed_add text := '"grid_groups": {"enabled": false}, ';
  list_marker text := '''grid_menus'', ';
  list_add text := '''grid_groups'', ''grid_menus'', ';
  block_marker text := '  s := p_sections -> ''grid_menus'';';
  block_add text := $blk$  s := p_sections -> 'grid_groups';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/grid_groups', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled') THEN errs := errs || public.reg_err_item('/sections/grid_groups/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/grid_groups/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"grid_groups": {"enabled"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no grid_menus section to patch (migration 1373 first)'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/grid_groups' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no grid_menus block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('grid_groups_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section grid_groups added to ui.features'),
        'Row grouping on the register grid (XL-7 g2, migration 1411): the switch is in Settings > Screens > Tables, default off. Display only. (migration 1411, contract 0.15.1411).');
