-- 4900_field_registers: offline register entry in Field mode. The registers a site team may fill without a connection are chosen in Settings > Screens > Interface > Field mode.
-- ui.features (the guarded setting) gains one section:
--   field_registers {keys} - the register keys (up to 20) shown in Field mode as "New entry"; default none (the feature is off until an admin picks registers).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change: a queued entry is sent through the normal register record endpoints, which check the rights again.
-- Mirror: apps/api/prisma/migrations/4900_field_registers/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"field_registers": {"keys": []}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''field_registers'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'field_registers';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/field_registers', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('keys') THEN errs := errs || public.reg_err_item('/sections/field_registers/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'keys' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'keys') IS DISTINCT FROM 'array' THEN
          errs := errs || public.reg_err_item('/sections/field_registers/keys', 'invalid', 'A list of register keys.');
        ELSIF jsonb_array_length(s -> 'keys') > 20 THEN
          errs := errs || public.reg_err_item('/sections/field_registers/keys', 'out_of_range', 'Up to 20 registers.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'keys') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z0-9_]{2,40}$') THEN
          errs := errs || public.reg_err_item('/sections/field_registers/keys', 'invalid', 'Register keys: lower case letters, digits and underscore.');
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"field_registers"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/field_registers' IN def) = 0 THEN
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
VALUES ('field_registers_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section field_registers added to ui.features'),
        'The registers open for offline entry in Field mode are chosen in Settings (migration 4900, contract 0.15.4900).');
