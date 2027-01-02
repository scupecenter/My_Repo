-- 202701021337_ui_qr_labels: WH-4 (migration 1519): QR label buttons on more records. ui.features gains the section qr_labels: the registers whose record shows a label button,
-- and whether warehouse items show one (with a bulk sheet). Display only; the code is drawn in the browser and opens the ordinary page, so scanning gives exactly the
-- rights the person already has. Default off: no register listed, warehouse false.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently, so every section added by other migrations stays. Additive; no permission change.
-- Mirror: db/sql/202701021337_ui_qr_labels.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"qr_labels": {"registers": [], "warehouse": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''qr_labels'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'qr_labels';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/qr_labels', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('registers', 'warehouse') THEN errs := errs || public.reg_err_item('/sections/qr_labels/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk = 'warehouse' AND jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/qr_labels/warehouse', 'invalid', 'true or false.');
        ELSIF kk = 'registers' AND (jsonb_typeof(s -> kk) <> 'array' OR jsonb_array_length(s -> kk) > 100
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> kk) e WHERE jsonb_typeof(e) <> 'string' OR char_length(e #>> '{}') NOT BETWEEN 1 AND 80)) THEN
          errs := errs || public.reg_err_item('/sections/qr_labels/registers', 'invalid', 'A list of up to 100 register keys.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"qr_labels"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/qr_labels' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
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

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('qr_labels_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section qr_labels added to ui.features'),
        'WH-4 (migration 1519): QR label buttons on register records and warehouse items. Display only, default off. (migration 1519, contract 0.15.1519).');
