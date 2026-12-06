-- Trigger coverage: entry-time link checks for 4 registers + custom-field validation for 12 more (records review 2026-12-05,
-- gaps G-B20, G-B21; docs/plans/2026-12-05-trigger-coverage.md).
-- G-B20: incidents, lessons_learned, contract_boq, warranty_dlp had no dedicated register_records trigger, so their optional links were
-- accepted unchecked at entry. The new trigger validates exactly the fields not covered by the hand-written contractor/table-link checks
-- (G-B05/G-B07 lane): incidents.permit_id, lessons_learned.incident_id/issue_id, contract_boq.warehouse_item_id/procurement_record_id,
-- warranty_dlp.as_built_record_id/snag_record_id, using each field's declared register_links row (target, state, record type, same_site).
-- Settings row links.entry_checks switches each register's check (default on).
-- G-B21: the generic custom-field check (custom_validate) now fires for the 12 enabled registers that had no custom_validate trigger.
-- Mirror: apps/api/prisma/migrations/4159_trigger_coverage/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- The generic check takes its entity from the FieldEntityType enum, which had no value for these 12 registers: the values are added here (additive,
-- nothing uses them in this transaction; the triggers below only carry the name as text, custom_validate casts it when a row is written).
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'warehouse';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'dismantle';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'car_booking';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'advance';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'invoice';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'incident';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'lesson';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'deliverable';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'equipment';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'daily_plan';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'boq_line';
ALTER TYPE "FieldEntityType" ADD VALUE IF NOT EXISTS 'warranty';

INSERT INTO settings (key, value, description, updated_at)
VALUES ('links.entry_checks',
        '{"incidents": true, "lessons_learned": true, "contract_boq": true, "warranty_dlp": true}'::jsonb,
        'Entry-time link checks per register (G-B20, migration 4159): false switches the check off for that register.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION reg_link_entry_checks() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  k public.register_links; v text; t public.register_records%ROWTYPE; errs jsonb := '[]'::jsonb; en boolean;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided')) THEN RETURN NEW; END IF;
  en := coalesce((SELECT (s.value ->> NEW.register_key)::boolean FROM public.settings s WHERE s.key = 'links.entry_checks'), true);
  IF NOT en THEN RETURN NEW; END IF;
  FOR k IN
    SELECT x.* FROM public.register_links x
     WHERE x.register_key = NEW.register_key AND x.is_active
       AND (x.register_key, x.field_code) IN (('incidents', 'permit_id'), ('lessons_learned', 'incident_id'), ('lessons_learned', 'issue_id'),
                                              ('contract_boq', 'warehouse_item_id'), ('contract_boq', 'procurement_record_id'),
                                              ('warranty_dlp', 'as_built_record_id'), ('warranty_dlp', 'snag_record_id'))
     ORDER BY x.sort_order, x.field_code
  LOOP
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
    SELECT * INTO t FROM public.register_records x
     WHERE x.register_key = k.target_register AND x.entity_id = v::uuid AND x.is_current AND x.state = k.target_state
       AND (k.target_record_type IS NULL OR x.record_type = k.target_record_type)
       AND public.app_region_read(x.is_global, x.region_id);
    IF NOT FOUND THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_not_found', 'Not a ' || k.target_state || ' record of ' || k.target_register || ' that you can see.');
    ELSIF k.same_site AND NEW.site_id IS NOT NULL AND t.site_id IS DISTINCT FROM NEW.site_id THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_other_site', 'The linked record belongs to another site.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_reg_link_entry_checks ON register_records;
CREATE TRIGGER b_reg_link_entry_checks BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key IN ('incidents', 'lessons_learned', 'contract_boq', 'warranty_dlp')) EXECUTE FUNCTION reg_link_entry_checks();

-- G-B21: the generic custom-field check fires for every enabled register that lacked it
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('warehouse', 'warehouse'), ('dismantle', 'dismantle'), ('car_dispatcher', 'car_booking'),
    ('financial_advances', 'advance'), ('invoices', 'invoice'), ('incidents', 'incident'), ('lessons_learned', 'lesson'),
    ('deliverables', 'deliverable'), ('tools_equipment', 'equipment'), ('daily_plan', 'daily_plan'), ('contract_boq', 'boq_line'),
    ('warranty_dlp', 'warranty')) AS v(k, e) LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS custom_validate_%s ON register_records', r.k);
    EXECUTE format('CREATE TRIGGER custom_validate_%s BEFORE INSERT OR UPDATE OF custom ON register_records FOR EACH ROW WHEN (NEW.register_key = %L) EXECUTE FUNCTION custom_validate(%L)', r.k, r.k, r.e);
  END LOOP;
END $$;

DO $$
BEGIN
  ALTER FUNCTION reg_link_entry_checks() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION reg_link_entry_checks() FROM PUBLIC;
END $$;

SELECT tpl_sync_all();
