-- 4160_ah71a_table_link_validation (contract 0.15.4160): entry-time validation of the table links (G-B05 of the registers best-practice review, 2026-12-05 §2.7).
-- Mirror: db/sql/4160_ah71a_table_link_validation.sql (kept identical).
--
-- The six table-link fields declared by 1088/1089 (rf_design.cluster_link_id, rf_design.site_owner_contact_id, rf_design.hld_doc_id,
-- rf_design.frequency_license_doc_id, acquisition.owner_contact_id, meetings.minutes_doc_id) have a picker (table_link_options) but no trigger:
-- any text typed or imported into them is accepted. Only deliverables.task_code/gate_code are checked (b_deliverables_rules, 0326), and those
-- two stay exactly as they are. This adds one BEFORE trigger in the style of b_invoice_links (0407): while the row is in entry, and only when
-- the value changed, the id must be a row of the declared source that the picker would offer — a cluster the caller can see, an active contact
-- of an active company, a document slot the caller can see (of the same site when the link declares same_site). A blank value drops the key.
-- The check is generic over register_table_links, so a table link declared later gets it without new code; task_definition / phase_gate values
-- are codes, not ids, so they are skipped here (their own trigger checks the code). This is entry-time validation only: the AFTER change-time
-- propagation (z_link_trigger_on_change, open PR #2939 / 5068) and the daily link_triggers_run() (0629) are untouched, and only ever see links
-- this trigger has already accepted.
-- Additive; no table, no grant, no permission change, nothing deleted.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION table_link_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t public.register_table_links%ROWTYPE; v text; errs jsonb := '[]'::jsonb;
  cl public.clusters%ROWTYPE; cc public.company_contacts%ROWTYPE; ds public.document_slots%ROWTYPE;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF public.app_is_seeding() OR NOT live THEN RETURN NEW; END IF;
  FOR t IN SELECT * FROM public.register_table_links x WHERE x.register_key = NEW.register_key AND x.is_active ORDER BY x.sort_order, x.field_code LOOP
    -- task_definition / phase_gate values are codes, not ids: the deliverables trigger checks them, not this one
    IF t.source_key IN ('task_definition', 'phase_gate') THEN CONTINUE; END IF;
    v := NEW.data ->> t.field_code;
    IF coalesce(v, '') = '' THEN
      IF NEW.data ? t.field_code THEN NEW.data := NEW.data - t.field_code; END IF;
      CONTINUE;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.data ->> t.field_code IS NOT DISTINCT FROM v THEN CONTINUE; END IF;   -- unchanged: never re-checked
    IF v !~* uuid_re THEN
      errs := errs || public.reg_err_item('/data/' || t.field_code, 'invalid', 'A row id of ' || t.source_key || '.');
      CONTINUE;
    END IF;
    IF t.source_key = 'cluster' THEN
      SELECT * INTO cl FROM public.clusters x WHERE x.id = v::uuid AND public.app_region_read(x.is_global, x.region_id);
      IF NOT FOUND THEN
        errs := errs || public.reg_err_item('/data/' || t.field_code, 'link_not_found', 'Not a cluster you can see.');
      END IF;
    ELSIF t.source_key = 'company_contact' THEN
      SELECT k.* INTO cc FROM public.company_contacts k JOIN public.external_parties ep ON ep.id = k.party_id
       WHERE k.id = v::uuid AND k.is_active AND ep.is_active;
      IF NOT FOUND THEN
        errs := errs || public.reg_err_item('/data/' || t.field_code, 'unknown_contact', 'Not an active contact of an active company.');
      END IF;
    ELSIF t.source_key = 'document_slot' THEN
      SELECT * INTO ds FROM public.document_slots x WHERE x.id = v::uuid AND public.app_region_read(false, x.region_id);
      IF NOT FOUND THEN
        errs := errs || public.reg_err_item('/data/' || t.field_code, 'link_not_found', 'Not a document of a site you can see.');
      ELSIF t.same_site AND NEW.site_id IS NOT NULL AND ds.site_id IS DISTINCT FROM NEW.site_id THEN
        errs := errs || public.reg_err_item('/data/' || t.field_code, 'link_other_site', 'The document belongs to another site.');
      END IF;
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_table_link_rules ON register_records;
CREATE TRIGGER b_table_link_rules BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW EXECUTE FUNCTION table_link_rules();

DO $$
BEGIN
  ALTER FUNCTION table_link_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION table_link_rules() FROM PUBLIC;
END $$;
