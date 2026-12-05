-- 4161_ah71a_fa_entry_links (contract 0.15.4161): entry-time validation of the Car Dispatcher / Financial Advances links (G-B06 of the registers best-practice review, 2026-12-05 §2.7).
-- Mirror: db/sql/4161_ah71a_fa_entry_links.sql (kept identical).
--
-- b_fa_rules (0076:646) is BEFORE UPDATE OF state and validates these links only when the record leaves entry, so while a booking or an advance
-- sits in entry any text is accepted; the import validator (0642, imp_link_errors) concedes the links "have no rule in entry at all". This adds
-- one BEFORE trigger in the style of b_invoice_links (0407:80) / b_fa_advance_link (0407:39), mirroring the submit-time rules of fa_rules at
-- entry, field by field, only when the value changed:
--   * car_dispatcher booking: procurement_record_id must be an approved Procurement record the caller can see (the assignment), of the site in
--     data.site_id when one is given; parent_booking_id must be an approved booking of the same assignment; vehicle_id must be an approved
--     vehicle the caller can see. Bookable / overlap stay submit-only (fa_rules): a booking in entry may name a vehicle whose permit expires
--     before the trip ends, and the submit still refuses it.
--   * financial_advances (advance, expense, settlement): procurement_record_id must be an approved Procurement record the caller can see, of
--     the record's site; parent_advance_id (advances) must be an approved advance of the same site and the same assignment. The advance_id of
--     an expense / settlement already has its entry-time trigger (b_fa_advance_link, 0407:39) and is untouched; the disbursed rule at submit
--     stays as it is.
-- The submit-time rules, the approval side effects (reservations, advance_state) and the import validator are untouched. This is entry-time
-- validation only: the AFTER change-time propagation (z_link_trigger_on_change, open PR #2939 / 5068) and the daily link_triggers_run() (0629)
-- are untouched, and only ever see links this trigger has already accepted.
-- Additive; no table, no grant, no permission change, nothing deleted.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION fa_entry_link_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  regs int[]; pr public.register_records%ROWTYPE; pb public.register_records%ROWTYPE; veh public.register_records%ROWTYPE; adv public.register_records%ROWTYPE;
BEGIN
  IF public.app_is_seeding() OR NOT live THEN RETURN NEW; END IF;
  IF NEW.register_key = 'car_dispatcher' AND NEW.record_type = 'booking' THEN
    -- the assignment (submit: fa_rules, "Choose an approved Procurement record (the assignment)")
    IF coalesce(d ->> 'procurement_record_id', '') = '' THEN NEW.data := NEW.data - 'procurement_record_id';
    ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'procurement_record_id' IS NOT DISTINCT FROM d ->> 'procurement_record_id') THEN
      IF d ->> 'procurement_record_id' !~* uuid_re THEN
        errs := errs || public.reg_err_item('/data/procurement_record_id', 'invalid', 'A Procurement record id.');
      ELSE
        regs := public.wf_actor_regions('procurement', 'view');
        SELECT * INTO pr FROM public.fa_latest('procurement') x WHERE x.entity_id = (d ->> 'procurement_record_id')::uuid
           AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
        IF NOT FOUND THEN
          errs := errs || public.reg_err_item('/data/procurement_record_id', 'unknown_assignment', 'Choose an approved Procurement record (the assignment).');
        ELSIF coalesce(d ->> 'site_id', '') <> '' AND d ->> 'site_id' <> pr.site_id::text THEN
          errs := errs || public.reg_err_item('/data/site_id', 'site_mismatch', 'The site is not the site of the assignment.');
        END IF;
      END IF;
    END IF;
    -- the booking to extend (submit: fa_rules, "The booking to extend is not an approved booking of the same assignment")
    IF coalesce(d ->> 'parent_booking_id', '') = '' THEN NEW.data := NEW.data - 'parent_booking_id';
    ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'parent_booking_id' IS NOT DISTINCT FROM d ->> 'parent_booking_id') THEN
      IF d ->> 'parent_booking_id' !~* uuid_re THEN
        errs := errs || public.reg_err_item('/data/parent_booking_id', 'invalid', 'A booking id.');
      ELSE
        regs := public.wf_actor_regions('car_dispatcher', 'view');
        SELECT * INTO pb FROM public.fa_latest('car_dispatcher') x WHERE x.record_type = 'booking' AND x.entity_id = (d ->> 'parent_booking_id')::uuid
           AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
        IF NOT FOUND THEN
          errs := errs || public.reg_err_item('/data/parent_booking_id', 'unknown_booking', 'The booking to extend is not an approved booking of the same assignment.');
        ELSIF coalesce(d ->> 'procurement_record_id', '') <> '' AND pb.data ->> 'procurement_record_id' IS DISTINCT FROM d ->> 'procurement_record_id' THEN
          errs := errs || public.reg_err_item('/data/parent_booking_id', 'unknown_booking', 'The booking to extend is not an approved booking of the same assignment.');
        END IF;
      END IF;
    END IF;
    -- the vehicle (submit: fa_rules, "Unknown vehicle"; bookable and overlap stay submit-only)
    IF coalesce(d ->> 'vehicle_id', '') = '' THEN NEW.data := NEW.data - 'vehicle_id';
    ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'vehicle_id' IS NOT DISTINCT FROM d ->> 'vehicle_id') THEN
      IF d ->> 'vehicle_id' !~* uuid_re THEN
        errs := errs || public.reg_err_item('/data/vehicle_id', 'invalid', 'A vehicle id.');
      ELSE
        regs := public.wf_actor_regions('car_dispatcher', 'view');
        SELECT * INTO veh FROM public.fa_latest('car_dispatcher') x WHERE x.record_type = 'vehicle' AND x.entity_id = (d ->> 'vehicle_id')::uuid
           AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
        IF NOT FOUND THEN
          errs := errs || public.reg_err_item('/data/vehicle_id', 'unknown_vehicle', 'Unknown vehicle.');
        END IF;
      END IF;
    END IF;
  ELSIF NEW.register_key = 'financial_advances' THEN
    -- the assignment (submit: fa_rules, "Choose an approved Procurement record (the assignment)")
    IF coalesce(d ->> 'procurement_record_id', '') = '' THEN NEW.data := NEW.data - 'procurement_record_id';
    ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'procurement_record_id' IS NOT DISTINCT FROM d ->> 'procurement_record_id') THEN
      IF d ->> 'procurement_record_id' !~* uuid_re THEN
        errs := errs || public.reg_err_item('/data/procurement_record_id', 'invalid', 'A Procurement record id.');
      ELSE
        regs := public.wf_actor_regions('procurement', 'view');
        SELECT * INTO pr FROM public.fa_latest('procurement') x WHERE x.entity_id = (d ->> 'procurement_record_id')::uuid
           AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
        IF NOT FOUND THEN
          errs := errs || public.reg_err_item('/data/procurement_record_id', 'unknown_assignment', 'Choose an approved Procurement record (the assignment).');
        ELSIF NEW.site_id IS NOT NULL AND pr.site_id IS DISTINCT FROM NEW.site_id THEN
          errs := errs || public.reg_err_item('/data/procurement_record_id', 'site_mismatch', 'The assignment belongs to another site.');
        END IF;
      END IF;
    END IF;
    -- the advance to top up (submit: fa_rules, "The advance to top up is not an approved advance"), advances only
    IF NEW.record_type = 'advance' THEN
      IF coalesce(d ->> 'parent_advance_id', '') = '' THEN NEW.data := NEW.data - 'parent_advance_id';
      ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'parent_advance_id' IS NOT DISTINCT FROM d ->> 'parent_advance_id') THEN
        IF d ->> 'parent_advance_id' !~* uuid_re THEN
          errs := errs || public.reg_err_item('/data/parent_advance_id', 'invalid', 'An advance id.');
        ELSE
          regs := public.wf_actor_regions('financial_advances', 'view');
          SELECT * INTO adv FROM public.fa_latest('financial_advances') x WHERE x.record_type = 'advance' AND x.entity_id = (d ->> 'parent_advance_id')::uuid
             AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
          IF NOT FOUND THEN
            errs := errs || public.reg_err_item('/data/parent_advance_id', 'unknown_advance', 'The advance to top up is not an approved advance.');
          ELSIF adv.site_id IS DISTINCT FROM NEW.site_id THEN
            errs := errs || public.reg_err_item('/data/parent_advance_id', 'unknown_advance', 'The advance to top up is not an approved advance of this site.');
          ELSIF coalesce(d ->> 'procurement_record_id', '') <> '' AND adv.data ->> 'procurement_record_id' IS DISTINCT FROM d ->> 'procurement_record_id' THEN
            errs := errs || public.reg_err_item('/data/parent_advance_id', 'unknown_advance', 'The advance to top up is not an approved advance of the same assignment.');
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_fa_entry_links ON register_records;
CREATE TRIGGER b_fa_entry_links BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key IN ('car_dispatcher', 'financial_advances')) EXECUTE FUNCTION fa_entry_link_rules();

DO $$
BEGIN
  ALTER FUNCTION fa_entry_link_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION fa_entry_link_rules() FROM PUBLIC;
END $$;
