-- 1769_hse_hub: the HSE and quality hub on the company page. Which cards the hub shows and which register keys each count card reads are set in Settings > Screens > HSE and quality hub.
-- ui.features (the guarded setting) gains one section:
--   hse_hub {widgets, keys} - widgets: orders, teams, score, docs, snags, issues, ncr, delay (true/false each, default all on);
--   keys: orders, issues, ncr, delay, each a list of register keys (up to 10) read from the records linked to the company (defaults procurement, issues, ncr, delay_damages).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change: the cards read what GET /entities/company/{id}/related and the performance rows already return.
-- Mirror: apps/api/prisma/migrations/1769_hse_hub/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"hse_hub": {"widgets": {"quality": true, "snags": true, "ncr": true, "incidents": true, "permits": true, "inspections": true}, "keys": {"ncr": ["ncr"], "incidents": ["incidents"], "permits": ["permits"], "inspections": ["inspections"]}, "fail_warn_pct": 10}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''hse_hub'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'hse_hub';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/hse_hub', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('widgets', 'keys', 'fail_warn_pct') THEN errs := errs || public.reg_err_item('/sections/hse_hub/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'widgets' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'widgets') <> 'object' THEN
          errs := errs || public.reg_err_item('/sections/hse_hub/widgets', 'invalid', 'An object.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'widgets') LOOP
            IF kk NOT IN ('quality', 'snags', 'ncr', 'incidents', 'permits', 'inspections') THEN errs := errs || public.reg_err_item('/sections/hse_hub/widgets/' || kk, 'unknown_key', 'Unknown card.');
            ELSIF jsonb_typeof(s -> 'widgets' -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/hse_hub/widgets/' || kk, 'invalid', 'true or false.'); END IF;
          END LOOP;
        END IF;
      END IF;
      IF s -> 'fail_warn_pct' IS NOT NULL AND (jsonb_typeof(s -> 'fail_warn_pct') <> 'number' OR (s ->> 'fail_warn_pct') !~ '^[0-9]{1,3}$' OR (s ->> 'fail_warn_pct')::int > 100) THEN
        errs := errs || public.reg_err_item('/sections/hse_hub/fail_warn_pct', 'invalid', 'A whole number from 0 to 100.');
      END IF;
      IF s -> 'keys' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'keys') <> 'object' THEN
          errs := errs || public.reg_err_item('/sections/hse_hub/keys', 'invalid', 'An object.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'keys') LOOP
            IF kk NOT IN ('ncr', 'incidents', 'permits', 'inspections') THEN errs := errs || public.reg_err_item('/sections/hse_hub/keys/' || kk, 'unknown_key', 'Unknown card.');
            ELSIF jsonb_typeof(s -> 'keys' -> kk) <> 'array' OR jsonb_array_length(s -> 'keys' -> kk) > 10
               OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'keys' -> kk) e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z0-9_]{2,40}$') THEN
              errs := errs || public.reg_err_item('/sections/hse_hub/keys/' || kk, 'invalid', 'Up to 10 register keys (lower case letters, digits, underscore).');
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"hse_hub"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/hse_hub' IN def) = 0 THEN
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
VALUES ('hse_hub_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section hse_hub added to ui.features'),
        'The contractor hub cards and the register keys they count are configurable in Settings (migration 1769, contract 0.15.1769).');
