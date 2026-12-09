-- 5135_readiness_calcs (story RG-RDY; spec 3.11): the calculated columns of Readiness & Handover, computed on read and never stored or typed:
--   open_controls             (D)  the controls still missing for the record, listed by name; blank when nothing is missing
--   ops_acceptance_valid_date (L)  = Ops Acceptance Date (J) when the O&M checklist is Done and O&M Accepted By (K) is set, or the checklist is
--                                  N/A with a reason and an approver (N/A Approved By), and the date is in the 2020-2035 window; otherwise blank
--   hoto_package_valid_date   (O)  the later of Site Access & Keys Handover Date (M) and HOTO Package Actual Date (N), when both are in the
--                                  2020-2035 window (the same formula the Site 360 cell reads); otherwise blank
--   closure_ready             (T)  Yes when the CW FAC and TE FAC tasks (B15/D17, D18) are done where they exist, no blocking Quality record is open
--                                  for the site (the Blocking rule of RG-QI: an unreleased Hold point, an unclosed NCR, or an open Major, Critical or
--                                  ungraded snag), and Obligations Closure Date (R), Closure Approved By and Closure Approval Date (S) are set
--   final_closure             (U)  = Closure Approval Date (S) when T is Yes; otherwise blank
-- readiness_calcs(record ids) answers them for readiness_handover records, batch like readiness_controls() of 5133. Computed on read, regions of
-- the caller apply (the readiness record must be readable), nothing is stored, no table or permission changes. The five fields are seeded as
-- derived register fields (the system fills them, they are never typed; a typed value under the same key is dropped on write by reg_clean_data).
-- The Quality Blocking predicate here is written out inline because quality_is_blocking() (5133) is not yet on main; the rule text is identical.
-- Mirror: pmis/apps/api/prisma/migrations/5135_readiness_calcs/migration.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION public.readiness_calcs(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  rec record; res jsonb := '{}'::jsonb; d jsonb;
  dt text; d2020 date := DATE '2020-01-01'; d2035 date := DATE '2035-12-31';
  omc text; ldate date; odate date; udate date;
  cw_bad boolean; te_bad boolean; qblock boolean; chg_pending int; legacy boolean;
  missing text[]; tready boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN res; END IF;
  FOR rec IN
    SELECT r.id, r.site_id, r.data FROM public.register_records r
    WHERE r.id = ANY (p_ids) AND r.register_key = 'readiness_handover' AND r.site_id IS NOT NULL AND public.app_region_read(r.is_global, r.region_id)
  LOOP
    d := coalesce(rec.data, '{}'::jsonb);
    -- L: Ops Acceptance Valid Date
    omc := lower(btrim(coalesce(d ->> 'om_checklist', '')));
    dt := btrim(coalesce(d ->> 'om_acceptance_date', ''));
    ldate := CASE
      WHEN (omc = 'done' OR (omc = 'n/a' AND btrim(coalesce(d ->> 'na_reason', '')) <> '' AND btrim(coalesce(d ->> 'na_approved_by', '')) <> ''))
           AND btrim(coalesce(d ->> 'om_accepted_by', '')) <> ''
           AND dt ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND dt::date BETWEEN d2020 AND d2035
      THEN dt::date END;
    -- O: HOTO Package Valid Date = the later of M and N, both in the window (as the Site 360 cell of 120)
    odate := CASE
      WHEN btrim(coalesce(d ->> 'hoto_package_actual_date', '')) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND (d ->> 'hoto_package_actual_date')::date BETWEEN d2020 AND d2035
           AND btrim(coalesce(d ->> 'access_keys_handover_date', '')) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           AND (d ->> 'access_keys_handover_date')::date BETWEEN d2020 AND d2035
      THEN greatest((d ->> 'hoto_package_actual_date')::date, (d ->> 'access_keys_handover_date')::date) END;
    -- CW FAC (B15/D17) and TE FAC (D18): done where they exist, as the site360 feed reads them
    SELECT bool_or(NOT (t.state IN ('approved', 'na', 'skipped') OR t.is_na)) INTO cw_bad
      FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
     WHERE t.site_id = rec.site_id AND td.code IN ('B15', 'D17');
    SELECT bool_or(NOT (t.state IN ('approved', 'na', 'skipped') OR t.is_na)) INTO te_bad
      FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
     WHERE t.site_id = rec.site_id AND td.code = 'D18';
    -- the Quality Blocking rule (identical to quality_is_blocking of 5133, inline until it lands)
    SELECT EXISTS (
      SELECT 1 FROM public.register_records q
      WHERE q.register_key = 'quality' AND q.site_id = rec.site_id AND q.is_current AND q.state <> 'voided'
        AND NOT (btrim(coalesce(q.data ->> 'closed_date', '')) <> '' OR lower(btrim(coalesce(q.data ->> 'result', ''))) = 'n/a')
        AND (lower(btrim(coalesce(q.data ->> 'point_type', ''))) = 'hold'
             OR q.record_type = 'ncr'
             OR (q.record_type = 'snag' AND (btrim(coalesce(q.data ->> 'severity', '')) = '' OR lower(btrim(q.data ->> 'severity')) IN ('major', 'critical'))))
    ) INTO qblock;
    SELECT count(*) INTO chg_pending FROM public.register_records c
     WHERE c.register_key = 'change_control' AND c.site_id = rec.site_id AND c.is_current AND c.state IN ('entry', 'in_review', 'in_approval');
    SELECT s.delivery_scenario::text IN ('hot_swap', 'cold_swap') INTO legacy FROM public.sites s WHERE s.id = rec.site_id;
    -- D: the missing controls, listed by name
    missing := ARRAY[]::text[];
    IF btrim(coalesce(d ->> 'commissioning_power_safe_date', '')) = '' THEN missing := missing || 'Commissioning Power Safe Date'; END IF;
    IF btrim(coalesce(d ->> 'uplink_ready_date', '')) = '' THEN missing := missing || 'Uplink Ready Date'; END IF;
    IF ldate IS NULL THEN missing := missing || 'Ops Acceptance'; END IF;
    IF btrim(coalesce(d ->> 'access_keys_handover_date', '')) = '' THEN missing := missing || 'Site Access & Keys Handover'; END IF;
    IF btrim(coalesce(d ->> 'hoto_package_actual_date', '')) = '' THEN missing := missing || 'HOTO Package Actual'; END IF;
    IF coalesce(legacy, false) AND btrim(coalesce(d ->> 'legacy_handover_date', '')) = '' THEN missing := missing || 'Legacy Handover'; END IF;
    IF btrim(coalesce(d ->> 'obligations_closure_date', '')) = '' THEN missing := missing || 'Obligations Closure Date'; END IF;
    IF btrim(coalesce(d ->> 'closure_approved_by', '')) = '' THEN missing := missing || 'Closure Approved By'; END IF;
    IF btrim(coalesce(d ->> 'closure_approval_date', '')) = '' THEN missing := missing || 'Closure Approval Date'; END IF;
    IF coalesce(cw_bad, false) THEN missing := missing || 'CW FAC task incomplete'; END IF;
    IF coalesce(te_bad, false) THEN missing := missing || 'TE FAC task incomplete'; END IF;
    IF qblock THEN missing := missing || 'Blocking quality record open'; END IF;
    IF chg_pending > 0 THEN missing := missing || 'Change control in flight'; END IF;
    -- T and U
    dt := btrim(coalesce(d ->> 'closure_approval_date', ''));
    tready := NOT qblock AND NOT coalesce(cw_bad, false) AND NOT coalesce(te_bad, false)
              AND btrim(coalesce(d ->> 'obligations_closure_date', '')) <> ''
              AND btrim(coalesce(d ->> 'closure_approved_by', '')) <> ''
              AND dt ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND dt::date BETWEEN d2020 AND d2035;
    udate := CASE WHEN tready THEN dt::date END;
    res := jsonb_set(res, ARRAY[rec.id::text], jsonb_build_object(
      'open_controls', CASE WHEN coalesce(array_length(missing, 1), 0) > 0 THEN to_jsonb(array_to_string(missing, '; ')) ELSE '""'::jsonb END,
      'ops_acceptance_valid_date', coalesce(to_jsonb(ldate::text), 'null'::jsonb),
      'hoto_package_valid_date', coalesce(to_jsonb(odate::text), 'null'::jsonb),
      'closure_ready', CASE WHEN tready THEN '"Yes"'::jsonb ELSE '"No"'::jsonb END,
      'final_closure', coalesce(to_jsonb(udate::text), 'null'::jsonb)), true);
  END LOOP;
  RETURN res;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.readiness_calcs(uuid[]) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.readiness_calcs(uuid[]) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.readiness_calcs(uuid[]) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.readiness_calcs(uuid[]) TO pmis_app;
  END IF;
END $$;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
VALUES
  ('readiness_handover', 'open_controls', 'Open Controls', 'الضوابط المفتوحة', 'text', false, false, true, NULL, false, 'Calculated', 140),
  ('readiness_handover', 'ops_acceptance_valid_date', 'Ops Acceptance Valid Date', 'تاريخ صلاحية قبول التشغيل والصيانة', 'date', false, false, true, NULL, true, 'Calculated', 150),
  ('readiness_handover', 'hoto_package_valid_date', 'HOTO Package Valid Date', 'تاريخ صلاحية حزمة HOTO', 'date', false, false, true, NULL, true, 'Calculated', 160),
  ('readiness_handover', 'closure_ready', 'Closure Ready', 'جاهزية الإقفال', 'list', false, false, true, '["Yes","No"]'::jsonb, true, 'Calculated', 170),
  ('readiness_handover', 'final_closure', 'Final Closure', 'الإقفال النهائي', 'date', false, false, true, NULL, true, 'Calculated', 180)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('readiness_calcs_applied', 'workflow', NULL,
        jsonb_build_object('function', 'readiness_calcs', 'fields', jsonb_build_array('open_controls', 'ops_acceptance_valid_date', 'hoto_package_valid_date', 'closure_ready', 'final_closure')),
        'RG-RDY: the calculated columns of Readiness & Handover (D, L, O, T, U) computed on read; migration 5135.');
