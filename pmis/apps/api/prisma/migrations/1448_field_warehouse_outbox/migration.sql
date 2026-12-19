-- 1448_field_warehouse_outbox (ENG-6, contract 0.15.1448). Field mode takes warehouse delivery and return notes offline, through the same queue as the snag photos and fixes.
-- One additive change: one optional key in the section "field_pwa" of ui.features (Settings > Screens > Field mode): `warehouse_outbox` (boolean, default false).
-- While it is false the Field screen has no Stock tab and nothing changes. A stored section without the key stays valid and takes the default.
-- No table, no permission change: a queued note is sent later with POST /warehouse/movements, the same door and the same rights as a note made online.
-- The stored text of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently (the 0846 pattern), so every section added by other migrations stays.
-- The key is inserted BEFORE show_distance/distance_unit so the 0846 markers stay intact for
-- later migrations (9949) that patch the same section; the conflict_* variants cover a database
-- where 9949 already ran. Idempotent either way.
-- Mirror: db/sql/1448_field_warehouse_outbox.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"distance_unit": "km"}';
  seed_add text := '"warehouse_outbox": false, "distance_unit": "km"}';
  seed_marker2 text := '"distance_unit": "km", "conflict_enabled"';
  seed_add2 text := '"warehouse_outbox": false, "distance_unit": "km", "conflict_enabled"';
  list_marker text := '''show_distance'', ''distance_unit'')';
  list_add text := '''warehouse_outbox'', ''show_distance'', ''distance_unit'')';
  list_marker2 text := '''show_distance'', ''distance_unit'', ''conflict_enabled''';
  list_add2 text := '''warehouse_outbox'', ''show_distance'', ''distance_unit'', ''conflict_enabled''';
  block_marker text := E'      IF jsonb_typeof(s -> ''enabled'') IS DISTINCT FROM ''boolean'' THEN\n        errs := errs || public.reg_err_item(''/sections/field_pwa/enabled'', ''invalid'', ''true or false.''); END IF;';
  block_add text := $blk$      IF (s -> 'warehouse_outbox') IS NOT NULL AND jsonb_typeof(s -> 'warehouse_outbox') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/field_pwa/warehouse_outbox', 'invalid', 'true or false.'); END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('warehouse_outbox' IN def) = 0 THEN
    IF position(seed_marker IN def) > 0 THEN
      EXECUTE replace(def, seed_marker, seed_add);
    ELSIF position(seed_marker2 IN def) > 0 THEN
      EXECUTE replace(def, seed_marker2, seed_add2);
    ELSE RAISE EXCEPTION 'ui_features_seed() has no field_pwa section (0846) to patch'; END IF;
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('warehouse_outbox' IN def) = 0 THEN
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa switch check to patch'; END IF;
    IF position(list_marker IN def) > 0 THEN
      EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
    ELSIF position(list_marker2 IN def) > 0 THEN
      EXECUTE replace(replace(def, list_marker2, list_add2), block_marker, block_add || block_marker);
    ELSE RAISE EXCEPTION 'ui_features_validate() has no field_pwa key list (0846) to patch'; END IF;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_warehouse_outbox_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'key warehouse_outbox added to section field_pwa', 'warehouse_outbox', false),
        'Field mode: warehouse notes through the offline queue, off by default (migration 1448, contract 0.15.1448).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
