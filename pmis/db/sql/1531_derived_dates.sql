-- 1531_derived_dates: item 14, dates a form can work out from other dates, OFF by default, switched on in Settings > Screens > Interface.
-- Mirror: apps/api/prisma/migrations/1531_derived_dates/migration.sql (kept byte-identical in db/sql/1531_derived_dates.sql).
--
-- Additive. ui.features gets the section derived_dates: warranty_end (false), equipment_next_due (false), equipment_interval_months (12, whole months 1 to 120) and
-- template_tokens (false). ui_features_seed() and ui_features_validate(jsonb) are patched in place and idempotently (the 1076 and 1444 pattern); the setting is still
-- written only through admin_set_ui_features (existing guard, reason, If-Match, audit). No new table, column, routine or grant.
--   * warranty_end: on the Warranty / DLP form, End Date = Start + Months while End Date is empty or still holds the value derived earlier.
--   * equipment_next_due: on the Tools & Equipment form, Next Due Date = Last Calibrated or Inspected + the interval above.
--   * template_tokens: a template value that is exactly {{today}}, {{today+N}}, {{today-N}} or {{me}} is resolved when the template is applied.
--   * A person's own entry always wins: typing in a derived field stops the derivation for that field. The server never derives or overwrites a stored date.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"derived_dates": {"warranty_end": false, "equipment_next_due": false, "equipment_interval_months": 12, "template_tokens": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''derived_dates'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'derived_dates';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/derived_dates', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('warranty_end', 'equipment_next_due', 'equipment_interval_months', 'template_tokens') THEN errs := errs || public.reg_err_item('/sections/derived_dates/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk = 'equipment_interval_months' THEN
          IF jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk) !~ '^[0-9]{1,3}$' OR (s ->> kk)::integer NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/sections/derived_dates/' || kk, 'out_of_range', 'A whole number of months, 1 to 120.'); END IF;
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/derived_dates/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"derived_dates"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/derived_dates' IN def) = 0 THEN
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

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('derived_dates_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section derived_dates added to ui.features, all off'),
        'Item 14 (migration 1461): derived dates and template tokens, off by default, the person can always override. (migration 1461, contract 0.15.1461).');
