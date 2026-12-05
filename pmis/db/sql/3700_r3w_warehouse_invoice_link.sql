-- 3700_r3w_warehouse_invoice_link: the supplier invoice of a warehouse receipt is a declared link (R-3 finding 5a; contract 0.15.3700). Stacked on #1952 (3240).
-- Mirror: db/sql/3700_r3w_warehouse_invoice_link.sql (kept identical to prisma/migrations/3700_r3w_warehouse_invoice_link/migration.sql).
--
-- 3240 gave a receipt the typed `invoice_no`. The Invoices register exists, so the invoice is now named by link, not typed twice:
--   * warehouse.invoice_record_id: optional field holding the id of an Invoices record, declared once in `register_links` (0409), enforce = false (generic picker, Related records
--     panel on both sides, orphan report, filters). Switch the check on in Settings > Register links after the orphan check.
--   * The typed `invoice_no` stays (old receipts keep it, the retro import fills it). While a receipt names an invoice, `invoice_no` is READ from that invoice, so the two never
--     disagree and the inbound completeness of 3240 counts the link as the invoice number.
--   * Only a receipt (PL or OPEN) carries the link (`receipt_only`); the invoice must be a current, not voided Invoices record the caller can see (`invoice_not_found`).
--   * Rule warehouse.invoice_link_required (Settings > Register rules, default off): a receipt must name its Invoices record.
-- Additive: one field, one link row, one trigger, one patched list function. No table, no grant, no permission change, nothing deleted. Idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT 'warehouse', 'invoice_record_id', 'Supplier invoice (Invoices register)', 'فاتورة المورّد (سجل الفواتير)', 'text', false, false, false, NULL::jsonb, false, 'Shipment', 83
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'warehouse')
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('warehouse', 'invoice_record_id', 'invoices', NULL::text, false, ARRAY['invoice_no', 'supplier']::text[], false, 3700)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

UPDATE register_definitions SET rules = '{"invoice_link_required": false}'::jsonb || coalesce(rules, '{}'::jsonb) WHERE register_key = 'warehouse';

DO $$
DECLARE def text; head text := 'SELECT jsonb_build_array(';
BEGIN
  def := pg_get_functiondef('public.register_rule_catalogue()'::regprocedure);
  IF position('invoice_link_required' IN def) = 0 THEN
    IF (length(def) - length(replace(def, head, ''))) / length(head) <> 1 THEN RAISE EXCEPTION 'register_rule_catalogue: the list start is not there exactly once'; END IF;
    def := replace(def, head, head || E'\n'
      || E'    jsonb_build_object(''register_key'', ''warehouse'', ''key'', ''invoice_link_required'', ''type'', ''boolean'', ''default'', false,\n'
      || E'      ''label_en'', ''A receipt must name its supplier invoice (Invoices register)'', ''label_ar'', ''الاستلام يجب أن يحدد فاتورة المورّد (سجل الفواتير)''),');
    EXECUTE def;
  END IF;
END $$;

-- Runs before 3240's b_wh_inbound_rules (triggers fire by name), so the invoice number is in place when completeness is worked out.
CREATE OR REPLACE FUNCTION wh_invoice_link_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; v text; inv public.register_records%ROWTYPE; rl jsonb;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
BEGIN
  IF public.app_is_seeding() OR NOT live THEN RETURN NEW; END IF;
  v := btrim(coalesce(d ->> 'invoice_record_id', ''));
  IF v = '' THEN
    IF d ? 'invoice_record_id' THEN NEW.data := d - 'invoice_record_id'; END IF;
    IF NEW.record_type IN ('pl', 'open') THEN
      SELECT x.rules INTO rl FROM public.register_definitions x WHERE x.register_key = 'warehouse';
      IF coalesce((rl ->> 'invoice_link_required')::boolean, false) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
          public.reg_err_item('/data/invoice_record_id', 'invoice_link_required', 'Settings require a receipt to name its supplier invoice.'))));
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.record_type IS NULL OR NEW.record_type NOT IN ('pl', 'open') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/data/invoice_record_id', 'receipt_only', 'Only a receipt (PL or OPEN) names a supplier invoice.'))));
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.data ->> 'invoice_record_id' IS NOT DISTINCT FROM v AND OLD.data ->> 'invoice_no' IS NOT DISTINCT FROM d ->> 'invoice_no' THEN RETURN NEW; END IF;
  IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/data/invoice_record_id', 'invalid', 'An Invoices record id.'))));
  END IF;
  SELECT * INTO inv FROM public.register_records x
    WHERE x.register_key = 'invoices' AND x.entity_id = v::uuid AND x.is_current AND x.state <> 'voided' AND public.app_region_read(x.is_global, x.region_id);
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/data/invoice_record_id', 'invoice_not_found', 'Not an Invoices record that you can see.'))));
  END IF;
  IF coalesce(inv.data ->> 'invoice_no', '') <> '' THEN
    NEW.data := jsonb_set(d, ARRAY['invoice_no'], to_jsonb(inv.data ->> 'invoice_no'));   -- read from the invoice, never typed against it
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_wh_invoice_link ON register_records;
CREATE TRIGGER a_wh_invoice_link BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'warehouse') EXECUTE FUNCTION wh_invoice_link_rule();

DO $$
BEGIN
  ALTER FUNCTION wh_invoice_link_rule() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION wh_invoice_link_rule() FROM PUBLIC;
  ALTER FUNCTION register_rule_catalogue() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION register_rule_catalogue() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_rule_catalogue() TO pmis_app;
  END IF;
END $$;

SELECT tpl_sync_all();
