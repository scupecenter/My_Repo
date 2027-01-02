-- 1065 (GR-7): finance controls over the existing registers, derived and read only. No table, no new register. Three views on the Finance hub:
-- (a) a 3-way match per order (ordered quantity and value of the Contract Quantities lines, received quantity of the warehouse receipts of the order, invoiced
-- amount of its invoices) flagged beyond a tolerance, (b) a duplicate invoice check (same supplier and invoice number), (c) a custody report per person
-- (open advances, balance, advances older than the grace days). Settings: the finance_hub section of the guarded ui.features setting gets the widget `controls`
-- `match_tolerance_pct` (0 to 100) and the switch `block_payment` (default OFF: the match only warns; when ON, an invoice cannot be saved as Paid while its
-- order is flagged by the 3-way match; the check runs in the API, no trigger, no stored flag); the grace days are the existing settle_warn_days. Approval limits by amount are not part of this item.
-- Only ui_features_seed() and ui_features_validate() are patched in place (idempotent, anchors checked, written to survive the other finance_hub patches).
-- No permission change: each view reads its registers with the visibility their screens use. Mirror: db/sql/1065_finance_controls.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE src text; blk text := $blk$
      IF s ? 'block_payment' AND jsonb_typeof(s -> 'block_payment') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/finance_hub/block_payment', 'invalid', 'On or off.');
      END IF;
      IF s ? 'match_tolerance_pct' THEN
        IF jsonb_typeof(s -> 'match_tolerance_pct') IS DISTINCT FROM 'number' OR (s ->> 'match_tolerance_pct')::numeric < 0 OR (s ->> 'match_tolerance_pct')::numeric > 100 THEN
          errs := errs || public.reg_err_item('/sections/finance_hub/match_tolerance_pct', 'invalid', 'A percent from 0 to 100.');
        END IF;
      END IF;
$blk$;
BEGIN
  src := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('match_tolerance_pct' IN src) = 0 THEN
    IF position('"finance_hub": {"widgets": {' IN src) = 0 OR position(', "aging_days": [30, 60]' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_seed(): the finance_hub seed is missing'; END IF;
    src := replace(src, '"finance_hub": {"widgets": {', '"finance_hub": {"widgets": {"controls": true, ');
    src := replace(src, ', "aging_days": [30, 60]', ', "aging_days": [30, 60], "match_tolerance_pct": 5, "block_payment": false');
    EXECUTE src;
  END IF;
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('match_tolerance_pct' IN src) = 0 THEN
    IF position('''settle_warn_days'', ''aging_days'')' IN src) = 0 OR position('''advances'', ''invoices'', ''quick_links''' IN src) = 0
       OR position(E'      IF s ? ''settle_warn_days'' THEN' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_validate(): the finance_hub block is missing'; END IF;
    src := replace(src, '''settle_warn_days'', ''aging_days'')', '''settle_warn_days'', ''aging_days'', ''match_tolerance_pct'', ''block_payment'')');
    src := replace(src, '''advances'', ''invoices'', ''quick_links''', '''advances'', ''invoices'', ''controls'', ''quick_links''');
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
