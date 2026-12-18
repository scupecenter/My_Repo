-- 4211_gb04_site_chain_links: entry-time validation for the site-chain links of G-B04 (registers best-practice review 2026-12-05, §2.7).
-- Mirror: db/sql/4211_gb04_site_chain_links.sql (kept identical to prisma/migrations/4211_gb04_site_chain_links/migration.sql).
--
-- G-B04 (see 4210 for the count and the split): this migration covers the 8 site-chain links — acquisition to its permit and RF design,
-- RF design back to its acquisition candidate, readiness handover to its as-built and quality records, warranty to its as-built and quality
-- records, and incidents to their permit. The 8 contractor/company links are G-B07, owned by the AH-71 group (a) build — not covered here.
-- The generic enforce switch (G-B03) is also AH-71's; these hand-written triggers follow the b_invoice_links (406:80) / b_fa_advance_link
-- (406:39) pattern and stay in force whether or not enforce is ever flipped.
--   acquisition.permit_id            -> permits_hse   (1081; same site)
--   acquisition.rf_design_id         -> rf_design     (1081; same site)
--   rf_design.acquisition_id         -> acquisition   (1081; same site)
--   readiness_handover.as_built_id   -> as_built      (1081; same site)
--   readiness_handover.snag_record_id -> quality      (1081; same site)
--   warranty_dlp.as_built_record_id  -> as_built      (1136; same site)
--   warranty_dlp.snag_record_id      -> quality       (1136; same site)
--   incidents.permit_id              -> permits_hse   (595; same site)
-- Entry only, only when the value changed; an empty value clears the key; the id must be a current approved record of the target (target_state,
-- target_record_type and same_site are read from the declared register_links row, so a later catalogue change applies without code). Old rows are
-- never refused unless their link value is edited, and seeding is untouched (app_is_seeding).
-- Additive; no table, no grant, no permission change; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION gb04_site_chain_link_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  k public.register_links; v text; t public.register_records%ROWTYPE; regs int[]; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided')) THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links x
   WHERE x.register_key = NEW.register_key AND x.is_active
     AND (x.register_key, x.field_code) IN (('acquisition', 'permit_id'), ('acquisition', 'rf_design_id'), ('rf_design', 'acquisition_id'), ('readiness_handover', 'as_built_id'), ('readiness_handover', 'snag_record_id'), ('warranty_dlp', 'as_built_record_id'), ('warranty_dlp', 'snag_record_id'), ('incidents', 'permit_id'))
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
DROP TRIGGER IF EXISTS b_gb04_site_chain_links ON register_records;
CREATE TRIGGER b_gb04_site_chain_links BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key IN ('acquisition', 'rf_design', 'readiness_handover', 'warranty_dlp', 'incidents')) EXECUTE FUNCTION gb04_site_chain_link_rules();

DO $$
BEGIN
  ALTER FUNCTION gb04_site_chain_link_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION gb04_site_chain_link_rules() FROM PUBLIC;
END $$;
