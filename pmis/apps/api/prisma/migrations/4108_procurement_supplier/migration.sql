-- 4108 (R-3 1a): the order names its supplier company. The order named the executing team (team_id) but
-- not the supplier company, so "who supplies this order" was typed again on every invoice. Adds the
-- optional supplier_party_id to Procurement with the same entry validation the invoices register uses
-- (406): an active company of the Contractors list (external_parties). Additive and idempotent. No new
-- table, no grant, no permission or role change.
-- Mirror: db/sql/4108_procurement_supplier.sql is kept identical to
-- prisma/migrations/4108_procurement_supplier/migration.sql.

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
VALUES
  ('procurement', 'supplier_party_id', 'Supplier company (Contractors list)', 'شركة المورّد (قائمة المقاولين)', 'text', false, false, false, NULL, false, 'Order', 55)
ON CONFLICT (register_key, code) DO NOTHING;

-- Entry validation, the 406 invoice_links_rules() pattern for the supplier company only.
CREATE OR REPLACE FUNCTION procurement_supplier_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb; uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided')) THEN RETURN NEW; END IF;
  IF coalesce(d ->> 'supplier_party_id', '') = '' THEN NEW.data := NEW.data - 'supplier_party_id';
  ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'supplier_party_id' IS NOT DISTINCT FROM d ->> 'supplier_party_id') THEN
    IF d ->> 'supplier_party_id' !~* uuid_re THEN
      errs := errs || public.reg_err_item('/data/supplier_party_id', 'invalid', 'A company id.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.external_parties x WHERE x.id = (d ->> 'supplier_party_id')::uuid AND x.is_active) THEN
      errs := errs || public.reg_err_item('/data/supplier_party_id', 'unknown_company', 'Not an active company of the Contractors list.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION procurement_supplier_rules() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION procurement_supplier_rules() FROM PUBLIC;
DROP TRIGGER IF EXISTS b_procurement_supplier ON register_records;
CREATE TRIGGER b_procurement_supplier BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'procurement') EXECUTE FUNCTION procurement_supplier_rules();
