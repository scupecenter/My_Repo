-- 9201_quality_register_snag_id: the Quality register carries a snag_id field, so a Quality record can name the snag it concerns (HELD-SNAG-1).
-- Mirror: db/sql/9201_quality_register_snag_id.sql (kept identical to prisma/migrations/9201_quality_register_snag_id/migration.sql).
--
--   quality_inspections.snag_id has existed since the first data model (checked for site since 0882), but the Quality register catalogue (register_fields) had no snag field,
--   so a Quality record could not name a snag from the screen. Owner principle (2026-11-26): registers feed each other, a value is typed once. The record now names the
--   snag (optional, picked from a list). Rules (blocking, on a version in entry only; a version in review or approved is history): the value must be a snag id, the snag
--   must exist, must not be cancelled, and must belong to the same site as the record (the same rule as 0882). Without a snag nothing changes.
--   Additive: one optional register field, one row trigger. No new table, no grant, no RLS or permission change, nothing deleted or edited.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('quality', 'snag_id', 'Snag', 'الملاحظة', 'text', false, false, false, NULL, false, 'Root cause', 150)
ON CONFLICT (register_key, code) DO NOTHING;

CREATE OR REPLACE FUNCTION quality_register_snag_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb; s public.snags%ROWTYPE;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
BEGIN
  IF NOT live THEN RETURN NEW; END IF;
  IF coalesce(d ->> 'snag_id', '') = '' THEN
    NEW.data := d - 'snag_id';
    RETURN NEW;
  END IF;
  IF d ->> 'snag_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    errs := errs || public.reg_err_item('/data/snag_id', 'invalid', 'A snag id.');
  ELSE
    SELECT * INTO s FROM public.snags x WHERE x.id = (d ->> 'snag_id')::uuid;
    IF NOT FOUND OR s.status = 'cancelled' THEN
      errs := errs || public.reg_err_item('/data/snag_id', 'snag_not_active', 'Not an existing snag that is still active.');
    ELSIF NEW.site_id IS NOT NULL AND s.site_id IS DISTINCT FROM NEW.site_id THEN
      errs := errs || public.reg_err_item('/data/snag_id', 'snag_other_site', 'The snag belongs to another site than this record.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_quality_register_snag_rules ON register_records;
CREATE TRIGGER b_quality_register_snag_rules BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'quality') EXECUTE FUNCTION quality_register_snag_rules();

DO $$
BEGIN
  ALTER FUNCTION quality_register_snag_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION quality_register_snag_rules() FROM PUBLIC;
END $$;
