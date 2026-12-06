-- 4214_gb26_inbound_links: the missing inbound links so warranty_dlp, contract_boq, deliverables and tools_equipment are reachable as link
-- targets (registers best-practice review 2026-12-05, G-B26).
-- Mirror: db/sql/4214_gb26_inbound_links.sql (kept identical to prisma/migrations/4214_gb26_inbound_links/migration.sql).
--
-- G-B26: no register links to warranty_dlp, contract_boq, deliverables, tools_equipment, daily_plan or site_creation as targets except the
-- dead 1155 rows (whose source registers do not exist). Four sensible inbound links are declared here, each with its field (1081/1082 pattern:
-- last section, max sort_order + 5), its register_links row (1155 pattern: written only when the field and the target register exist,
-- enforce = false like the other new links, sort_orders from the next free, 1440) and entry-time validation in the same migration — so these
-- new links do not repeat G-B04 (unchecked at write time). The validation follows the b_invoice_links (406:80) pattern and reads
-- target_state / target_record_type / same_site from the declared row.
--   as_built.boq_record_id               -> contract_boq   (the BOQ line the as-built quantities were measured against; the review §1.3
--                                                            notes as-built quantities have no link back to the BOQ line; BOQ is global, same_site false)
--   readiness_handover.warranty_record_id -> warranty_dlp  (the warranty/DLP counter the handover — PAC — starts; same site)
--   readiness_handover.deliverable_record_id -> deliverables (a deliverable accepted at handover; same site)
--   quality.tool_record_id              -> tools_equipment (the calibrated tool/equipment the inspection was done with; same site)
-- Two of the six G-B26 targets are NOT given a register_links row here, deliberately: daily_plan and site_creation have no register_records
-- rows at all (daily_plan lives in daily_plans/daily_plan_rows, site_creation in site_drafts), and every link surface — the generic picker,
-- the orphan report, the Related panel and this trigger — reads register_records of the target. A declared row would offer an empty picker
-- and refuse every value. Making either of them a register_records-backed register is a bigger build and is left as a follow-up; site_creation
-- itself is linked to its site by 4213 (G-B25).
-- Additive; no table, no grant, no permission change; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('as_built', 'boq_record_id', 'BOQ line (optional)', 'بند الكميات (اختياري)'),
  ('readiness_handover', 'warranty_record_id', 'Warranty / DLP record (optional)', 'سجل الضمان وفترة العيوب (اختياري)'),
  ('readiness_handover', 'deliverable_record_id', 'Deliverable (optional)', 'المُسلَّم (اختياري)'),
  ('quality', 'tool_record_id', 'Tool / equipment used (optional)', 'الأداة / المعدة المستخدمة (اختياري)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('as_built', 'boq_record_id', 'contract_boq', NULL::text, false, ARRAY['boq_no', 'item_desc']::text[], false, 1440),
  ('readiness_handover', 'warranty_record_id', 'warranty_dlp', NULL::text, true, ARRAY['warranty_kind', 'serial_no']::text[], false, 1450),
  ('readiness_handover', 'deliverable_record_id', 'deliverables', NULL::text, true, ARRAY['deliverable_no', 'title']::text[], false, 1460),
  ('quality', 'tool_record_id', 'tools_equipment', NULL::text, true, ARRAY['equipment_no', 'name']::text[], false, 1470)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

CREATE OR REPLACE FUNCTION gb26_link_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  k public.register_links; v text; t public.register_records%ROWTYPE; regs int[]; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided')) THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links x
   WHERE x.register_key = NEW.register_key AND x.is_active
     AND (x.register_key, x.field_code) IN (('as_built', 'boq_record_id'), ('readiness_handover', 'warranty_record_id'), ('readiness_handover', 'deliverable_record_id'), ('quality', 'tool_record_id'))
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
DROP TRIGGER IF EXISTS b_gb26_links ON register_records;
CREATE TRIGGER b_gb26_links BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key IN ('as_built', 'readiness_handover', 'quality')) EXECUTE FUNCTION gb26_link_rules();

-- the upload / download templates read the register fields
SELECT tpl_sync_all();

DO $$
BEGIN
  ALTER FUNCTION gb26_link_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION gb26_link_rules() FROM PUBLIC;
END $$;
