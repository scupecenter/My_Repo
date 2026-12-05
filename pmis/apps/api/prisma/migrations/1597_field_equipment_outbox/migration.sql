-- 1597_field_equipment_outbox (WH-5, contract 0.15.1597). Field mode takes equipment check-out and check-in (found by scan) offline, through the same queue.
-- One additive change: one optional key in the section "field_pwa" of ui.features (Settings > Screens > Field mode): `equipment_outbox` (boolean, default false).
-- While it is false the Field screen does not change. A stored section without the key stays valid and takes the default.
-- No table, no permission change: a queued action is sent later through the endpoint the online screen already uses, with the same rights.
-- The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently (the 0846 pattern), so every section and every key added by other migrations stays.
-- Mirror: db/sql/1597_field_equipment_outbox.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"distance_unit": "km"';
  seed_add text := '"distance_unit": "km", "equipment_outbox": false';
  list_marker text := '''show_distance'', ''distance_unit''';
  list_add text := '''show_distance'', ''distance_unit'', ''equipment_outbox''';
  block_marker text := E'      IF jsonb_typeof(s -> ''enabled'') IS DISTINCT FROM ''boolean'' THEN\n        errs := errs || public.reg_err_item(''/sections/field_pwa/enabled'', ''invalid'', ''true or false.''); END IF;';
  block_add text := $blk$      IF (s -> 'equipment_outbox') IS NOT NULL AND jsonb_typeof(s -> 'equipment_outbox') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/equipment_outbox', 'invalid', 'true or false.'); END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('equipment_outbox' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section (0846) to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('equipment_outbox' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa key list (0846) to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa switch check to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_equipment_outbox_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'key equipment_outbox added to section field_pwa', 'equipment_outbox', false),
        'Field mode: Field mode takes equipment check-out and check-in (found by scan) offline, through the same queue. Off by default (migration 1597, contract 0.15.1597).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
