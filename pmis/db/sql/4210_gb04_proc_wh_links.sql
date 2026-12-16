-- 4210_gb04_proc_wh_links: entry-time validation for the procurement and warehouse links of G-B04 (registers best-practice review 2026-12-05, §2.7).
-- Mirror: db/sql/4210_gb04_proc_wh_links.sql (kept identical to prisma/migrations/4210_gb04_proc_wh_links/migration.sql).
--
-- G-B04: the landed register_links with neither generic enforcement (enforce = false everywhere, G-B03) nor a hand-written validation trigger
-- accept any typed or imported id at write time. The review counts 28 such links; recounting its §4.3 list gives 27 — the 28th is the dead
-- G-B01 link (deliverables.acceptance_record_id -> acceptance_tests), whose target register does not exist. This migration covers the 5
-- procurement/warehouse links of that set; 4211 covers the 8 site-chain links and 4212 the 6 issue/risk/meeting/lesson links. The 8
-- contractor/company links are NOT covered here: they are G-B07, owned by the AH-71 group (a) build — do not duplicate its triggers. The
-- generic enforce switch (G-B03) is also AH-71's; these hand-written triggers follow the b_invoice_links (406:80) / b_fa_advance_link
-- (406:39) pattern and stay in force whether or not enforce is ever flipped.
--   grid-power.procurement_record_id         -> procurement   (1080; same_site follows the declaration — G-B08 sets it true, open PR #3040)
--   meetings.procurement_record_id      -> procurement   (888; a meeting spans sites, same_site false)
--   contract_boq.procurement_record_id  -> procurement   (1130; same_site follows the declaration — G-B08 sets it true, open PR #3040)
--   as_built.warehouse_record_id        -> warehouse     (888; same site)
--   tools_equipment.warehouse_record_id -> warehouse     (1082; same_site false)
-- Entry only, only when the value changed; an empty value clears the key; the id must be a current approved record of the target (target_state,
-- target_record_type and same_site are read from the declared register_links row, so a later catalogue change applies without code). Old rows are
-- never refused unless their link value is edited, and seeding is untouched (app_is_seeding).
-- Additive; no table, no grant, no permission change; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION gb04_proc_wh_link_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  k public.register_links; v text; t public.register_records%ROWTYPE; regs int[]; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided')) THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links x
   WHERE x.register_key = NEW.register_key AND x.is_active
     AND (x.register_key, x.field_code) IN (('gecol', 'procurement_record_id'), ('meetings', 'procurement_record_id'), ('contract_boq', 'procurement_record_id'), ('as_built', 'warehouse_record_id'), ('tools_equipment', 'warehouse_record_id'))
   ORDER BY x.sort_order, x.field_code LOOP
    v := NEW.data ->> k.field_code;
    IF coalesce(v, '') = '' THEN
      IF NEW.data ? k.field_code THEN NEW.data := NEW.data - k.field_code; END IF;
      CONTINUE;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.data ->> k.field_code IS NOT DISTINCT FROM v THEN CONTINUE; END IF;
    IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'invalid', 'A record id of ' || k.target_register || '.');
      CONTINUE;
    END IF;
    regs := public.wf_actor_regions(k.target_register, 'view');
    SELECT * INTO t FROM public.register_records x
     WHERE x.register_key = k.target_register AND x.entity_id = v::uuid AND x.is_current AND x.state = k.target_state
       AND (k.target_record_type IS NULL OR x.record_type = k.target_record_type)
       AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
    IF NOT FOUND THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_not_found', 'Not a ' || k.target_state || ' record of ' || k.target_register || ' that you can see.');
    ELSIF k.same_site AND NEW.site_id IS NOT NULL AND t.site_id IS DISTINCT FROM NEW.site_id THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_other_site', 'The linked record belongs to another site.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_gb04_proc_wh_links ON register_records;
CREATE TRIGGER b_gb04_proc_wh_links BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key IN ('gecol', 'meetings', 'contract_boq', 'as_built', 'tools_equipment')) EXECUTE FUNCTION gb04_proc_wh_link_rules();

DO $$
BEGIN
  ALTER FUNCTION gb04_proc_wh_link_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION gb04_proc_wh_link_rules() FROM PUBLIC;
END $$;
