-- 9420_advanced_ops_review_hardening: three tighten-only fixes to the advanced-operations doors (Claude review of #3596). Bodies are the current ones (9120, 9135) plus the guards. Nothing is widened; no table, no grant, no permission key.
--   1. incident_capa_save (9135): the investigation row is read FOR UPDATE, so a close that commits between the "is it closed" check and the CAPA upsert can no longer let a CAPA land on a closed investigation (the 9344 closed-row trigger and the close door serialise on the same row).
--   2. document_review_stamp (9120): a stamp needs the sites.documents EDIT right on the file's slot region, in addition to the view right that document_review_file_visible already checks. A view-only user can no longer stamp. System Admin and global editors are unchanged.
--   3. vendor_sla_assess (9120): the client-supplied measured values are limited to the metrics of the active rules of the party (a declared set: the metrics an admin put in vendor_sla_rules), each a finite number between 0 and 1000000. late_tasks stays counted on the server (a sent value is ignored, as before). An unknown metric key, a non-object, a non-number or an out-of-range value is refused (check_violation). A rule whose metric is not sent is skipped as before.
-- Owner, REVOKE and GRANT are repeated; EXECUTE for pmis_app is unchanged (CREATE OR REPLACE keeps it). Mirror: apps/api/prisma/migrations/9420_advanced_ops_review_hardening/migration.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION incident_capa_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inv record; r record; v_id uuid := nullif(p_body ->> 'id', '')::uuid;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('incidents', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO inv FROM public.incident_investigations
   WHERE id = (p_body ->> 'investigation_id')::uuid FOR UPDATE;
  IF inv.id IS NULL THEN RAISE EXCEPTION 'investigation not found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT public.advanced_ops_incident_region_ok(inv.region_id) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF inv.status = 'closed' THEN
    RAISE EXCEPTION 'investigation is closed' USING ERRCODE = 'check_violation'; END IF;
  IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.incident_capa_actions c WHERE c.id = v_id AND c.investigation_id <> inv.id) THEN
    RAISE EXCEPTION 'the action belongs to another investigation' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.incident_capa_actions AS x
    (id, investigation_id, kind, action_en, action_ar, owner_id, due_date, status,
     effectiveness_check, verified_by, verified_at, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), inv.id, p_body ->> 'kind', p_body ->> 'action_en',
    nullif(p_body ->> 'action_ar', ''), nullif(p_body ->> 'owner_id', '')::uuid,
    (p_body ->> 'due_date')::date, coalesce(nullif(p_body ->> 'status', ''), 'open'),
    nullif(p_body ->> 'effectiveness_check', ''),
    CASE WHEN p_body ->> 'status' = 'verified' THEN public.app_actor() END,
    CASE WHEN p_body ->> 'status' = 'verified' THEN clock_timestamp() END, public.app_actor())
  ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, action_en = EXCLUDED.action_en,
    action_ar = EXCLUDED.action_ar, owner_id = EXCLUDED.owner_id, due_date = EXCLUDED.due_date,
    status = EXCLUDED.status, effectiveness_check = EXCLUDED.effectiveness_check,
    verified_by = EXCLUDED.verified_by, verified_at = EXCLUDED.verified_at
  RETURNING x.* INTO r;
  UPDATE public.incident_investigations SET status = 'capa_pending'
   WHERE id = inv.id AND status IN ('open', 'investigating');
  PERFORM public.log_audit_write('incident_capa_save', 'incident_capa_action', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION document_review_stamp(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f record; r record; min_rev int; slot record; eregs integer[];
BEGIN
  PERFORM public.advanced_ops_require('document_review');
  SELECT * INTO f FROM public.document_files WHERE id = (p_body ->> 'file_id')::uuid;
  IF f.id IS NULL THEN RAISE EXCEPTION 'document file not found' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.document_review_file_visible(f.id);
  SELECT sl.region_id, sl.is_global INTO slot
    FROM public.document_files df JOIN public.document_slots sl ON sl.id = df.slot_id WHERE df.id = f.id;
  eregs := public.wf_actor_regions('sites.documents', 'edit');
  IF eregs IS NOT NULL AND (cardinality(eregs) = 0
      OR NOT (slot.is_global OR slot.region_id = ANY (eregs))) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_body ->> 'stamp_type' = 'approved' AND f.uploaded_by = public.app_actor()
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'the uploader cannot approve-stamp their own file' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.document_review_stamps AS x
    (file_id, review_id, reviewer_id, stamp_type, note, position, round)
  VALUES (f.id, nullif(p_body ->> 'review_id', '')::uuid, public.app_actor(), p_body ->> 'stamp_type',
    nullif(p_body ->> 'note', ''), coalesce(p_body -> 'position', '{}'::jsonb),
    coalesce((p_body ->> 'round')::int, 1))
  ON CONFLICT (file_id, reviewer_id, stamp_type, round) DO UPDATE
    SET note = EXCLUDED.note, position = EXCLUDED.position, review_id = EXCLUDED.review_id
  RETURNING x.* INTO r;
  min_rev := coalesce((public.advanced_ops_cfg() -> 'document_review' ->> 'min_reviewers')::int, 2);
  PERFORM public.log_audit_write('document_review_stamp', 'document_file', f.id::text,
    NULL, to_jsonb(r), r.note);
  RETURN jsonb_build_object('stamp', to_jsonb(r), 'summary', public.document_review_stamps_json(f.id),
    'min_reviewers', min_rev);
END $$;

CREATE OR REPLACE FUNCTION vendor_sla_assess(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE party uuid := (p_body ->> 'party_id')::uuid;
  p_start date := (p_body ->> 'period_start')::date; p_end date := (p_body ->> 'period_end')::date;
  rule record; measured numeric; breach numeric; amount numeric; out_rows jsonb := '[]'::jsonb; d record; m record;
BEGIN
  PERFORM public.advanced_ops_require('vendor_sla');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('contractors', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties WHERE id = party) THEN
    RAISE EXCEPTION 'contractor/vendor not found' USING ERRCODE = 'no_data_found'; END IF;
  IF jsonb_typeof(p_body -> 'measured') IS NOT NULL AND jsonb_typeof(p_body -> 'measured') <> 'null' THEN
    IF jsonb_typeof(p_body -> 'measured') <> 'object' THEN
      RAISE EXCEPTION 'measured must be an object of metric values' USING ERRCODE = 'check_violation'; END IF;
    FOR m IN SELECT e.key AS k, e.value AS v FROM jsonb_each(p_body -> 'measured') e LOOP
      IF m.k = 'late_tasks' THEN CONTINUE; END IF; -- counted on the server; a sent value is ignored (as before)
      IF NOT EXISTS (SELECT 1 FROM public.vendor_sla_rules r
                      WHERE r.is_active AND (r.party_id IS NULL OR r.party_id = party) AND r.metric = m.k) THEN
        RAISE EXCEPTION 'measured metric % has no active rule for this party', m.k USING ERRCODE = 'check_violation'; END IF;
      IF jsonb_typeof(m.v) <> 'number' OR (m.v #>> '{}')::numeric < 0 OR (m.v #>> '{}')::numeric > 1000000 THEN
        RAISE EXCEPTION 'measured value of % must be a number from 0 to 1000000', m.k USING ERRCODE = 'check_violation'; END IF;
    END LOOP;
  END IF;
  FOR rule IN SELECT * FROM public.vendor_sla_rules
               WHERE is_active AND (party_id IS NULL OR party_id = party)
                 AND (nullif(p_body ->> 'rule_id', '') IS NULL OR id = (p_body ->> 'rule_id')::uuid)
               ORDER BY metric LOOP
    IF rule.metric = 'late_tasks' THEN
      SELECT count(*) INTO measured FROM public.task_instances t
       WHERE t.external_party_id = party
         AND coalesce(t.due_date, t.sla_target_date) BETWEEN p_start AND p_end
         AND coalesce(t.sla_end_date, CURRENT_DATE) > coalesce(t.due_date, t.sla_target_date);
    ELSE
      measured := (p_body -> 'measured' ->> rule.metric)::numeric;
      IF measured IS NULL THEN CONTINUE; END IF;
    END IF;
    breach := greatest(0, measured - rule.target_value);
    amount := least(coalesce(rule.cap_amount, breach * rule.penalty_per_unit),
                    breach * rule.penalty_per_unit);
    INSERT INTO public.vendor_sla_deductions AS x
      (party_id, rule_id, period_start, period_end, measured_value, breach_units, amount, currency,
       status, source_ref, created_by)
    VALUES (party, rule.id, p_start, p_end, measured, breach, round(amount, 2), rule.currency,
      CASE WHEN coalesce((public.advanced_ops_cfg() -> 'vendor_sla' ->> 'auto_deductions')::boolean, false)
           THEN 'approved' ELSE 'proposed' END,
      nullif(p_body ->> 'source_ref', ''), public.app_actor())
    ON CONFLICT (party_id, rule_id, period_start, period_end) DO UPDATE
      SET measured_value = EXCLUDED.measured_value, breach_units = EXCLUDED.breach_units,
          amount = EXCLUDED.amount, currency = EXCLUDED.currency, source_ref = EXCLUDED.source_ref
      WHERE x.status IN ('proposed', 'approved')
    RETURNING x.* INTO d;
    IF d.id IS NOT NULL THEN out_rows := out_rows || to_jsonb(d); END IF;
  END LOOP;
  PERFORM public.log_audit_write('vendor_sla_assess', 'external_party', party::text,
    NULL, jsonb_build_object('period_start', p_start, 'period_end', p_end, 'deductions', out_rows),
    nullif(p_body ->> 'reason', ''));
  RETURN jsonb_build_object('party_id', party, 'period_start', p_start, 'period_end', p_end,
    'deductions', out_rows);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['incident_capa_save(jsonb)', 'document_review_stamp(jsonb)', 'vendor_sla_assess(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
