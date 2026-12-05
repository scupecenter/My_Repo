-- 4162_ah71a_contractor_link_validation (contract 0.15.4162): entry-time validation of the contractor/company links (G-B07 of the registers best-practice review, 2026-12-05 §2.7).
-- Mirror: db/sql/4162_ah71a_contractor_link_validation.sql (kept identical).
--
-- Eight inbound links to the Contractors register have no check at all (1082/1087/1130/1136, all enforce = false, no trigger): deliverables.contractor_id,
-- tools_equipment.contractor_id, daily_plan.contractor_id, risks.contractor_id, rf_design.site_owner_company_id, acquisition.owner_company_id,
-- contract_boq.contractor_record_id, warranty_dlp.contractor_record_id. A deleted/voided company id, or a team id where the link declares
-- target_record_type = 'company', is accepted silently (the picker restricts, the database does not). This adds one BEFORE trigger that loops over
-- the declared links to Contractors, in the style of register_link_rules (0409/0410): while the row is in entry, and only when the value changed,
-- the id must be a current approved Contractors record the caller can see; where the link declares target_record_type = 'company' it must be a
-- company record, not a team; and where the record is a company, its external party must exist and be active. The party check is the point: a
-- company whose CoStatus is Suspended, Blacklisted, Terminated, Inactive, Expired or Closed has its party deactivated at approval (Q294, 0065)
-- while its register record stays approved, so the approved-record check alone would still accept it; the party_inactive code is the established
-- one (0061). A blank value drops the key. Links whose declaration says target_record_type is NULL (contract_boq, warranty_dlp) accept any current
-- approved Contractors record, team included, as declared. This is entry-time validation only: the AFTER change-time propagation
-- (z_link_trigger_on_change, open PR #2939 / 5068) and the daily link_triggers_run() (0629) are untouched, and only ever see links this trigger
-- has already accepted.
-- Additive; no table, no grant, no permission change, nothing deleted.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION contractor_link_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  k public.register_links%ROWTYPE; v text; errs jsonb := '[]'::jsonb;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  regs int[]; t public.register_records%ROWTYPE; active boolean;
BEGIN
  IF public.app_is_seeding() OR NOT live THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links x WHERE x.register_key = NEW.register_key AND x.target_register = 'contractors' AND x.is_active ORDER BY x.sort_order, x.field_code LOOP
    v := NEW.data ->> k.field_code;
    IF coalesce(v, '') = '' THEN
      IF NEW.data ? k.field_code THEN NEW.data := NEW.data - k.field_code; END IF;
      CONTINUE;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.data ->> k.field_code IS NOT DISTINCT FROM v THEN CONTINUE; END IF;   -- unchanged: never re-checked
    IF v !~* uuid_re THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'invalid', 'A company id of the Contractors register.');
      CONTINUE;
    END IF;
    regs := public.wf_actor_regions('contractors', 'view');
    SELECT * INTO t FROM public.register_records x
     WHERE x.register_key = 'contractors' AND x.entity_id = v::uuid AND x.is_current AND x.state = 'approved'
       AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
    IF NOT FOUND THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_not_found', 'Not an approved record of the Contractors register that you can see.');
    ELSIF k.target_record_type IS NOT NULL AND t.record_type IS DISTINCT FROM k.target_record_type THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_wrong_type', 'A ' || t.record_type || ' id is not a company: choose a company of the Contractors register.');
    ELSIF t.record_type = 'company' THEN
      -- a company record's entity id is its party id (0061/0065): a suspended or blacklisted company stays approved as a record, its party is deactivated
      SELECT p.is_active INTO active FROM public.external_parties p WHERE p.id = v::uuid;
      IF NOT FOUND THEN
        errs := errs || public.reg_err_item('/data/' || k.field_code, 'unknown_company', 'Not a company of the Contractors list.');
      ELSIF NOT active THEN
        errs := errs || public.reg_err_item('/data/' || k.field_code, 'party_inactive', 'The company is inactive (suspended, blacklisted, terminated or closed).');
      END IF;
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_contractor_link_rules ON register_records;
CREATE TRIGGER b_contractor_link_rules BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW EXECUTE FUNCTION contractor_link_rules();

DO $$
BEGIN
  ALTER FUNCTION contractor_link_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION contractor_link_rules() FROM PUBLIC;
END $$;
