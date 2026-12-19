-- 1062 (G-4): cost baseline, committed, invoiced and forecast per package on the Finance hub. Derived only: no table, no new input but the budget per package,
-- which is a setting. Additive: the finance_hub section of the guarded ui.features setting gets the widget `cost` (the card can be hidden, like the others)
-- and `cost_budget` (package code to budget, validated against the BoqPackage list). Only ui_features_seed() and ui_features_validate() are patched in place
-- (idempotent, anchor checked). No permission change; the card reads the contract_boq and invoices registers with the visibility their screens use.
-- Mirror: db/sql/1062_finance_cost_view.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE src text; blk text := $blk$
      IF s ? 'cost_budget' THEN
        IF jsonb_typeof(s -> 'cost_budget') IS DISTINCT FROM 'object' THEN
          errs := errs || public.reg_err_item('/sections/finance_hub/cost_budget', 'invalid', 'An object: package code to budget.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'cost_budget') LOOP
            IF NOT EXISTS (SELECT 1 FROM public.list_values lv WHERE lv.catalogue_code = 'BoqPackage' AND lv.code = kk) THEN
              errs := errs || public.reg_err_item('/sections/finance_hub/cost_budget/' || left(kk, 40), 'unknown_key', 'Not a package of the BOQ packages list.');
            ELSIF jsonb_typeof(s -> 'cost_budget' -> kk) IS DISTINCT FROM 'number' OR (s -> 'cost_budget' ->> kk)::numeric < 0 OR (s -> 'cost_budget' ->> kk)::numeric > 1000000000000 THEN
              errs := errs || public.reg_err_item('/sections/finance_hub/cost_budget/' || left(kk, 40), 'invalid', 'A number from 0 to 1,000,000,000,000.');
            END IF;
          END LOOP;
        END IF;
      END IF;
$blk$;
BEGIN
  src := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('cost_budget' IN src) = 0 THEN
    -- Anchors survive the other finance_hub patches (0816 'outstanding', 1065 'controls'): the widget
    -- goes first inside the widgets object and cost_budget right before settle_warn_days.
    IF position('"finance_hub": {"widgets": {' IN src) = 0 OR position('}, "settle_warn_days": 30, "aging_days": [30, 60]' IN src) = 0
      THEN RAISE EXCEPTION 'ui_features_seed(): the finance_hub seed is missing'; END IF;
    src := replace(src, '"finance_hub": {"widgets": {', '"finance_hub": {"widgets": {"cost": true, ');
    src := replace(src, '}, "settle_warn_days": 30, "aging_days": [30, 60]', '}, "cost_budget": {}, "settle_warn_days": 30, "aging_days": [30, 60]');
    EXECUTE src;
  END IF;
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('cost_budget' IN src) = 0 THEN
    IF position('''widgets'', ''settle_warn_days'', ''aging_days''' IN src) = 0 OR position('''advances'', ''invoices'', ''quick_links'', ''templates''' IN src) = 0
       OR position(E'      IF s ? ''settle_warn_days'' THEN' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_validate(): the finance_hub block is missing'; END IF;
    src := replace(src, '''widgets'', ''settle_warn_days'', ''aging_days''', '''widgets'', ''cost_budget'', ''settle_warn_days'', ''aging_days''');
    src := replace(src, '''advances'', ''invoices'', ''quick_links'', ''templates''', '''advances'', ''invoices'', ''quick_links'', ''templates'', ''cost''');
    src := replace(src, E'      IF s ? ''settle_warn_days'' THEN', blk || E'      IF s ? ''settle_warn_days'' THEN');
    EXECUTE src;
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
