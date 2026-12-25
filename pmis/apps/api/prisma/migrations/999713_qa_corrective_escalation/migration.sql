-- 999713_qa_corrective_escalation: critical NCR/Snag -> Corrective WO
-- -> QA_ASSURANCE escalation.
-- Mirror: db/sql/999713_qa_corrective_escalation.sql (byte-identical to
-- prisma/migrations/999713_qa_corrective_escalation/migration.sql).
--
-- What existed: corrective_work_orders is an enabled register (8102)
-- with a declared defect_record_id link to quality, but a critical
-- NCR/Snag created no work order and escalated to nobody. QA_ASSURANCE
-- is seeded as a least-privilege role in #4405 (12711, with the manual
-- qa_assurance_escalate_critical door for a QA holder) and sensitive
-- portal work routes to QA_ASSURANCE in #4415 (stacked
-- #4412 -> #4413 -> #4415; this carrier is independent of that stack
-- and does not jump it: it neither edits nor depends on those heads).
--
-- What this adds, over the existing engines only (no new table, no
-- parallel committee, no new trigger): one function folded into the
-- existing outbound_on_register_record() trigger function (the 999711
-- fold pattern, trigger budget unchanged). When a quality record of
-- type ncr or snag with a configured severity (Critical by default) is
-- finally approved and not closed, it:
--   1. opens ONE entry corrective_work_orders draft (Corrective,
--      Critical, source Defect, defect_record_id = the quality entity;
--      never an approved record, independent verifier/ESAR gates of
--      8102 still apply before it can close);
--   2. escalates to QA_ASSURANCE: holders are resolved through the
--      existing automation_flow_recipients role audience, the record
--      creator and approver are excluded (QA independence: assurance
--      never assures its own work), and holders are notified through
--      the central notify_emit;
--   3. raises ONE steering_submissions row in the existing
--      steering_committees (project board for the site project first,
--      else the global committee, the #4405 selection; kind 'other'
--      under governance.authority_matrix, exceeds_pmo_delegation).
--      No committee is created: with no enabled committee the
--      escalation stays QA notify + Outbox and says committee_missing;
--   4. emits exactly one deduped Outbox event through the one door
--      automation_emit_event (source quality, event
--      qa_critical_violation, the #4405 event) and writes one audit
--      row, which is also the idempotency marker: a repeat approval
--      creates no second WO, submission or notification.
-- Settings live in register_definitions.rules.corrective_escalation of
-- quality (Settings > Register rules shows the object; code defaults
-- below fill a missing or malformed value). Merge order: after #4405
-- so the QA_ASSURANCE role exists; before it, holder resolution simply
-- finds nobody and the WO + steering + Outbox legs still work.
-- Sorts after 999711/999712 and before the 9997 policy sweep / 9998
-- definer patch in lexicographic order; 999713 verified free on main
-- c33874e39105 and in the registry.

SELECT set_config('app.region_ids', '*', true);

-- 1. Settings seed (admin-editable object; never overwrites an admin edit).
UPDATE register_definitions
   SET rules = rules || jsonb_build_object('corrective_escalation', jsonb_build_object(
         'enabled', true,
         'severities', jsonb_build_array('Critical'),
         'record_types', jsonb_build_array('ncr', 'snag'),
         'escalate_to_committee', true,
         'notify_qa', true,
         'qa_role', 'QA_ASSURANCE'))
 WHERE register_key = 'quality'
   AND NOT (rules ? 'corrective_escalation');

-- 2. The one settings reader: stored object over code defaults.
CREATE OR REPLACE FUNCTION public.qa_corrective_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
           'enabled', true, 'severities', jsonb_build_array('Critical'),
           'record_types', jsonb_build_array('ncr', 'snag'),
           'escalate_to_committee', true, 'notify_qa', true,
           'qa_role', 'QA_ASSURANCE')
         || coalesce((SELECT d.rules -> 'corrective_escalation' FROM public.register_definitions d
                       WHERE d.register_key = 'quality'
                         AND jsonb_typeof(d.rules -> 'corrective_escalation') = 'object'), '{}'::jsonb)
$$;

-- 3. Critical NCR/Snag -> Corrective WO -> QA_ASSURANCE escalation.
CREATE OR REPLACE FUNCTION public.qa_corrective_on_register_change(
  p_op text, p_old public.register_records, p_new public.register_records) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb := public.qa_corrective_settings();
  src public.register_records := p_new;
  wo public.register_records;
  committee public.steering_committees;
  qa_ids uuid[] := ARRAY[]::uuid[];
  presenter uuid;
  submission_id uuid;
  proj_id uuid;
  proj_code text;
  notified int := 0;
  matrix jsonb;
  matrix_forces boolean := false;
  dedupe text := 'qa-corrective:' || src.entity_id::text;
  subj jsonb;
BEGIN
  IF p_op <> 'UPDATE' OR src.state <> 'approved'
     OR (p_old IS NOT NULL AND p_old.state = 'approved') THEN
    RETURN;
  END IF;
  IF src.register_key <> 'quality' THEN RETURN; END IF;
  IF coalesce(cfg ->> 'enabled', 'true') = 'false' THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(cfg -> 'record_types') = 'array'
                        THEN cfg -> 'record_types' ELSE '["ncr","snag"]'::jsonb END) t
                  WHERE lower(t) = lower(coalesce(src.record_type, ''))) THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(cfg -> 'severities') = 'array'
                        THEN cfg -> 'severities' ELSE '["Critical"]'::jsonb END) t
                  WHERE lower(t) = lower(coalesce(src.data ->> 'severity', ''))) THEN
    RETURN;
  END IF;
  -- A closed/verified NCR or a passed/closed snag escalates nothing.
  IF lower(coalesce(src.data ->> 'ncr_status', '')) IN ('closed', 'verified')
     OR lower(coalesce(src.data ->> 'result', '')) IN ('pass', 'passed', 'accepted', 'closed', 'verified') THEN
    RETURN;
  END IF;
  -- Idempotency marker: one escalation per quality entity, ever.
  IF EXISTS (SELECT 1 FROM public.audit_log a
              WHERE a.action = 'qa_corrective_escalated' AND a.entity_id = src.entity_id::text) THEN
    RETURN;
  END IF;

  -- 1. Corrective WO draft (reuse a manually linked one, never duplicate).
  SELECT * INTO wo FROM public.register_records x
   WHERE x.register_key = 'corrective_work_orders' AND x.state <> 'voided'
     AND x.data ->> 'defect_record_id' = src.entity_id::text
     AND NOT EXISTS (SELECT 1 FROM public.register_records n
                      WHERE n.entity_id = x.entity_id AND n.version_no > x.version_no)
   ORDER BY x.created_at LIMIT 1;
  IF wo.id IS NULL THEN
    INSERT INTO public.register_records
      (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
    VALUES (gen_random_uuid(), 'corrective_work_orders', NULL, src.site_id, src.region_id,
            src.site_id IS NULL, true, 'entry', NULL,
            jsonb_build_object(
              'wo_no', 'CWO-' || coalesce(nullif(btrim(src.data ->> 'record_code'), ''),
                                           substr(src.entity_id::text, 1, 8)),
              'title', left('Corrective work: ' || coalesce(
                        nullif(btrim(src.data ->> 'description'), ''),
                        nullif(btrim(src.data ->> 'record_code'), ''),
                        'critical ' || coalesce(src.record_type, 'quality') || ' record'), 300),
              'description', coalesce(src.data ->> 'description', ''),
              'work_type', 'Corrective',
              'source', 'Defect',
              'priority', 'Critical',
              'status', 'Reported',
              'reported_date', CASE WHEN coalesce(src.data ->> 'raised_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                                    THEN src.data ->> 'raised_date' ELSE current_date::text END,
              'sla_due_date', CASE WHEN coalesce(src.data ->> 'due_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                                   THEN src.data ->> 'due_date' ELSE (current_date + 1)::text END,
              'defect_record_id', src.entity_id::text,
              'remark', 'Generated from the approved critical ' || coalesce(src.record_type, 'quality')
                        || ' record; QA_ASSURANCE escalation 999713.'),
            'automation')
    RETURNING * INTO wo;
  END IF;

  -- 2. QA_ASSURANCE holders, independent of creator and approver.
  SELECT coalesce(array_agg(DISTINCT r.user_id), ARRAY[]::uuid[]) INTO qa_ids
    FROM public.automation_flow_recipients(
           jsonb_build_object('type', 'role',
             'role', coalesce(nullif(cfg ->> 'qa_role', ''), 'QA_ASSURANCE')),
           src.region_id, NULL, NULL) r
   WHERE r.user_id IS DISTINCT FROM src.created_by
     AND r.user_id IS DISTINCT FROM src.approved_by;
  IF coalesce(cfg ->> 'notify_qa', 'true') <> 'false' AND cardinality(qa_ids) > 0 THEN
    BEGIN
      notified := public.notify_emit(qa_ids, 'alert_rule',
        'Critical ' || coalesce(src.record_type, 'quality') || ' escalated to QA Assurance',
        'A critical ' || coalesce(src.record_type, 'quality') || ' record ('
          || coalesce(src.data ->> 'record_code', src.entity_id::text)
          || ') opened a corrective work order and is escalated for independent QA assurance.',
        '/registers/quality', NULL, src.region_id, 'quality', 'none', NULL);
    EXCEPTION WHEN OTHERS THEN
      notified := 0;
    END;
  END IF;

  -- 3. Steering committee submission (existing committees only).
  SELECT s.project_id INTO proj_id FROM public.sites s WHERE s.id = src.site_id;
  IF proj_id IS NOT NULL THEN
    SELECT p.code INTO proj_code FROM public.projects p WHERE p.id = proj_id;
  END IF;
  SELECT value INTO matrix FROM public.settings WHERE key = 'governance.authority_matrix';
  IF coalesce(matrix ->> 'enabled', 'false') = 'true'
     AND jsonb_typeof(matrix -> 'rows') = 'array' THEN
    SELECT coalesce(bool_or(coalesce(r ->> 'always_committee', 'false') = 'true'), false)
      INTO matrix_forces
      FROM jsonb_array_elements(matrix -> 'rows') r
     WHERE r ->> 'kind' = 'other';
  END IF;
  IF coalesce(cfg ->> 'escalate_to_committee', 'true') <> 'false' OR matrix_forces THEN
    SELECT * INTO committee FROM public.steering_committees c
     WHERE c.enabled AND ((c.scope_kind = 'project' AND proj_code IS NOT NULL AND c.project_code = proj_code)
                          OR c.scope_kind = 'global')
     ORDER BY (c.scope_kind = 'project') DESC, c.created_at
     LIMIT 1;
    presenter := coalesce(qa_ids[1], src.created_by, src.approved_by);
    IF committee.id IS NOT NULL AND presenter IS NOT NULL THEN
      SELECT s.id INTO submission_id FROM public.steering_submissions s
       WHERE s.gate_ref = dedupe ORDER BY s.created_at LIMIT 1;
      IF submission_id IS NULL THEN
        INSERT INTO public.steering_submissions
          (committee_id, project_code, project_id, site_id, kind, title, summary,
           presenter_id, raised_by_level, deviation_summary, recommendation,
           exceeds_pmo_delegation, delegation_basis, stage, gate_ref, due_at)
        VALUES (committee.id, proj_code, proj_id, src.site_id, 'other',
          left('QA escalation: critical ' || coalesce(src.record_type, 'quality') || ' '
               || coalesce(src.data ->> 'record_code', src.entity_id::text), 300),
          'Critical ' || coalesce(src.record_type, 'quality')
            || ' approved; corrective work order opened and escalated to QA_ASSURANCE for independent assurance.',
          presenter, 'pmo',
          coalesce(src.data ->> 'description', ''),
          'QA_ASSURANCE reviews and recommends; the corrective work order closes only through its independent verifier and ESAR gates.',
          true,
          'Critical NCR/Snag corrective escalation to QA_ASSURANCE (999713); authority matrix kind other.',
          'committee', dedupe, now() + interval '7 days')
        RETURNING id INTO submission_id;
      END IF;
    END IF;
  END IF;

  -- 4. Audit (idempotency marker) + one deduped Outbox event.
  subj := jsonb_build_object(
    'register_key', 'quality', 'record_type', src.record_type,
    'record_id', src.entity_id::text, 'version_id', src.id::text,
    'site_id', src.site_id::text, 'region_id', src.region_id,
    'project_id', proj_id::text, 'project_code', proj_code,
    'severity', src.data ->> 'severity',
    'corrective_wo_id', wo.entity_id::text,
    'qa_role', coalesce(nullif(cfg ->> 'qa_role', ''), 'QA_ASSURANCE'),
    'qa_holder_ids', to_jsonb(qa_ids), 'qa_notified', notified,
    'target_committee_id', committee.id::text,
    'target_scope_kind', committee.scope_kind,
    'committee_missing', committee.id IS NULL,
    'steering_submission_id', submission_id::text,
    'raised_by_role', 'QA_ASSURANCE', 'bypass_pm', true,
    'origin_actor', 'qa_corrective_escalation',
    'recipient_ids', to_jsonb(qa_ids),
    'label_en', 'Critical quality record escalated to QA Assurance',
    'label_ar', 'صُعّد سجل جودة حرج إلى ضمان الجودة',
    'link', '/registers/quality',
    'occurrence_key', dedupe);
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('qa_corrective_escalated', 'register_record', src.entity_id::text, subj,
          'Critical NCR/Snag opened a Corrective WO and escalated to QA_ASSURANCE (migration 999713).');
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.automation_emit_event('quality', 'qa_critical_violation', subj, dedupe);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
END $$;

-- 4. Fold into the existing trigger function (no new trigger).
DO $$
DECLARE def text;
  anchor text := '  IF TG_OP = ''UPDATE'' THEN PERFORM public.reg_emit_change_row(TG_OP, OLD, NEW); ELSE PERFORM public.reg_emit_change_row(TG_OP, NULL, NEW); END IF;';
BEGIN
  def := pg_get_functiondef('public.outbound_on_register_record()'::regprocedure);
  IF position('qa_corrective_on_register_change' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN
      RAISE EXCEPTION '999713: outbound_on_register_record anchor not found';
    END IF;
    EXECUTE replace(def, anchor,
      '  IF TG_OP = ''UPDATE'' THEN PERFORM public.qa_corrective_on_register_change(TG_OP, OLD, NEW); END IF;' || E'\n' || anchor);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['qa_corrective_settings()',
                           'qa_corrective_on_register_change(text,public.register_records,public.register_records)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('qa_corrective_escalation_applied', 'workflow', NULL,
        jsonb_build_object('migration', '999713', 'qa_role', 'QA_ASSURANCE'),
        'Critical NCR/Snag to Corrective WO to QA_ASSURANCE escalation over steering_committees, authority_matrix and the Outbox (migration 999713).');
