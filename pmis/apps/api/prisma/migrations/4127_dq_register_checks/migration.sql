-- 4127_dq_register_checks: CP-01 (joint review 2026-12-05), with the R-3 register-completeness fields folded in. The Data quality
-- report (0476) checked sites, tasks and document slots only; register records — the largest entry surface — were never read. This
-- adds three register checks (register_required_empty already landed with DI-8, 10210; here it gains the designated fields) to the same
-- engine and the same report page (Settings > Data > Quality), all OFF by default: the closed check list is the union with the DI-8 list
-- (intake_waiting, pmo_data_freshness kept), so this door never rejects a check main already knows. The closed
-- check list grows, but the default setting does not switch any of them on.
--   * register_required_empty: current (is_current) records where a required field (register_fields.required, active, not derived) or
--     an admin-designated expected field is empty. The designations are a new closed-list setting key required_register_fields whose
--     default carries the R-3 completeness fields (procurement.supplier_party_id, warehouse.invoice_record_id,
--     contractors.insurance_expiry, incidents.contractor_record_id, incidents.authority_notified_date, change_control.cost_impact,
--     change_control.time_impact_days, gecol.billing_account_no, invoices.gecol_record_id) — the R-3 fold. A designated pair that is
--     not (yet) an active register field reports nothing, so the check stays silent until the R-3 carrier migrations land.
--   * register_duplicate_number: two or more current records of one register sharing a number value (active text fields named *_no,
--     code or number). Warn-only, as E-09; the shared value itself is never returned, only the record ids.
--   * register_dates_out_of_order: a current record whose earlier date of a declared pair is after its later one. The pairs are
--     derived from the field codes: an opener (start, from, request, raised, submitted, received, applied, issued, disbursed,
--     invoice, incident) against a closer (end, to, approval, resolution, closed, due, paid, accepted, completion, finish) with the
--     same remaining stem (work_start_date vs work_end_date, invoice_date vs due_date).
--   * register_dangling_links: a current record whose declared link field (register_links 0409, register_table_links 1088) holds an
--     id no current record of the target register (or row of the fixed source: cluster, company_contact, document_slot) still has.
-- Rows carry the register, the record id, the region and the name of what is wrong — never a field value. Records are read with the
-- caller's regions ((is_global OR region visible), the register visibility rule), as the site checks already are.
-- Additive: one redefined settings door (data_quality_normalize: longer closed check list, the new key, backward compatible with a
-- writer that does not send it), one new read door dq_register_link_fields() (the link catalogues are definer-owned, so the API
-- cannot read them directly), no table, no grant or permission change. The checks run in the API report query, as the existing five.
-- Mirror: db/sql/4127_dq_register_checks.sql (kept byte-identical with apps/api/prisma/migrations/4127_dq_register_checks/migration.sql).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION data_quality_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled": true, "checks": ["site_required_empty", "dates_out_of_order", "site_without_contractor", "orphan_ids", "missing_photos"], "required_site_fields": ["latitude", "longitude", "site_type"], "required_register_fields": ["procurement.supplier_party_id", "warehouse.invoice_record_id", "contractors.insurance_expiry", "incidents.contractor_record_id", "incidents.authority_notified_date", "change_control.cost_impact", "change_control.time_impact_days", "gecol.billing_account_no", "invoices.gecol_record_id"], "max_rows": 100}'::jsonb;
  chk text[] := ARRAY['site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_duplicate_number', 'register_dates_out_of_order', 'register_dangling_links'];
  flds text[] := ARRAY['name_ar', 'latitude', 'longitude', 'address', 'site_type', 'site_scenario', 'sub_region', 'cluster_id', 'rf_survey_date', 'acquisition_date', 'project_phase'];
  rflds text[] := ARRAY['procurement.supplier_party_id', 'warehouse.invoice_record_id', 'contractors.insurance_expiry', 'incidents.contractor_record_id', 'incidents.authority_notified_date', 'change_control.cost_impact', 'change_control.time_impact_days', 'gecol.billing_account_no', 'invoices.gecol_record_id'];
  bad text; out jsonb := '{}'::jsonb; arr jsonb; el jsonb; k text; allowed text[]; maxlen int;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The Data quality settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('enabled', 'checks', 'required_site_fields', 'required_register_fields', 'max_rows');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'enabled') = 'boolean' THEN out := out || jsonb_build_object('enabled', p -> 'enabled');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/enabled', 'invalid', 'enabled is true or false.');
  ELSE out := out || jsonb_build_object('enabled', d -> 'enabled'); END IF;
  IF jsonb_typeof(p -> 'max_rows') = 'number' AND (p ->> 'max_rows')::numeric = trunc((p ->> 'max_rows')::numeric) AND (p ->> 'max_rows')::numeric BETWEEN 10 AND 500 THEN
    out := out || jsonb_build_object('max_rows', (p ->> 'max_rows')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/max_rows', 'invalid', 'max_rows is a whole number from 10 to 500.');
  ELSE out := out || jsonb_build_object('max_rows', 100); END IF;
  FOREACH k IN ARRAY ARRAY['checks', 'required_site_fields', 'required_register_fields'] LOOP
    allowed := CASE k WHEN 'checks' THEN chk WHEN 'required_site_fields' THEN flds ELSE rflds END;
    maxlen := CASE k WHEN 'required_register_fields' THEN 40 ELSE 20 END;
    arr := '[]'::jsonb;
    IF jsonb_typeof(p -> k) = 'array' AND jsonb_array_length(p -> k) <= maxlen THEN
      FOR el IN SELECT value FROM jsonb_array_elements(p -> k) LOOP
        IF jsonb_typeof(el) = 'string' AND (el #>> '{}') = ANY (allowed) AND NOT arr @> jsonb_build_array(el) THEN arr := arr || jsonb_build_array(el);
        ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('Each value is one of: %s, once.', array_to_string(allowed, ', '))); END IF;
      END LOOP;
    ELSIF p_strict AND (p ? k) THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('%s is a list.', k));
    ELSIF p_strict AND k = 'required_register_fields' THEN
      -- a writer from before 4127 does not send the key: keep the stored designations instead of failing the save.
      arr := coalesce(public.data_quality_cfg() -> k, d -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('%s is a list.', k));
    ELSE arr := d -> k; END IF;
    out := out || jsonb_build_object(k, arr);
  END LOOP;
  RETURN out;
END $$;

-- The link catalogues (register_links 0409, register_table_links 1088) are definer-owned; this door lists the active link fields so
-- the Data quality dangling-links check can test them without table rights. Read only, no row data.
CREATE OR REPLACE FUNCTION dq_register_link_fields() RETURNS TABLE (register_key text, field_code text, target_register text, target_source text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' AND public.app_ctx_get('via') IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY SELECT k.register_key, k.field_code, k.target_register, NULL::text FROM public.register_links k WHERE k.is_active
  UNION ALL
  SELECT t.register_key, t.field_code, NULL::text, t.source_key FROM public.register_table_links t WHERE t.is_active;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['data_quality_normalize(jsonb,boolean)', 'dq_register_link_fields()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  REVOKE ALL ON FUNCTION data_quality_normalize(jsonb, boolean) FROM pmis_app;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dq_register_link_fields() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_quality_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'data_quality.report', 'added_checks', jsonb_build_array('register_required_empty', 'register_duplicate_number', 'register_dates_out_of_order', 'register_dangling_links'), 'added_key', 'required_register_fields', 'read', 'dq_register_link_fields'),
        'CP-01: register records join the Data quality report, checks off by default; the required_register_fields default carries the R-3 completeness fields (migration 4127).');
