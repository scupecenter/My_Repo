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
-- Shipped OFF (item 19): governance.qa_escalation.enabled defaults
-- false in the settings seed, the registry default, the register
-- rules seed and every code default below, so nothing escalates
-- until an admin explicitly enables it in Settings. Settings also
-- live in register_definitions.rules.corrective_escalation of
-- quality (Settings > Register rules shows the object; code defaults
-- below fill a missing or malformed value). Merge order: after #4405
-- so the QA_ASSURANCE role exists; before it, holder resolution simply
-- finds nobody and the WO + steering + Outbox legs still work.
--
-- Folded from the duplicate carrier #4445 (999696; this carrier is the
-- survivor, #4445 closes only after this merges with a 100% no-loss
-- proof): the governance.qa_escalation settings key + Settings Key
-- Matrix registry row (canonical for enabled, critical_severities,
-- create_corrective_work_order, escalate_role and fallback_roles;
-- register rules keep record_types, escalate_to_committee and
-- notify_qa; can_execute is hard false), the idempotent QA_ASSURANCE
-- role seed, the quality.corrective_work_order_id /
-- qa_escalation_state and corrective_work_orders.qa_source_key link
-- fields with link-back, PROJECT_ASSURANCE then QUALITY_MANAGER
-- fallback holders (creator/approver still excluded) while
-- QA_ASSURANCE has no independent holder, the qa_escalate_record()
-- door (the raise-NCR API path escalates the moment a critical NCR is
-- raised, before approval; the approval fold answers the same
-- idempotent chain), and the pure qa-escalation.rules.ts mirror. One
-- chain only: WO + independent notify + steering submission + one
-- deduped Outbox event, whichever door arrives first.
-- Sorts after 999711/999712 and before the 9997 policy sweep / 9998
-- definer patch in lexicographic order; 999713 verified free on main
-- c33874e39105 and in the registry.

SELECT set_config('app.region_ids', '*', true);


-- 0. Folded #4445: governance.qa_escalation settings key + registry row
-- (shipped OFF; can_execute hard false), idempotent QA_ASSURANCE
-- role seed, and the link fields.
DO $$
BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    INSERT INTO public.settings (key, value, description, updated_at) VALUES
      ('governance.qa_escalation',
       '{"enabled": false, "critical_severities": ["critical"], "create_corrective_work_order": true, "escalate_role": "QA_ASSURANCE", "fallback_roles": ["PROJECT_ASSURANCE", "QUALITY_MANAGER"], "can_execute": false}'::jsonb,
       'QA_ASSURANCE escalation (999713): a critical NCR/Snag opens/links one Corrective Work Order and escalates to QA_ASSURANCE holders (fallbacks PROJECT_ASSURANCE, QUALITY_MANAGER). Non-critical never escalates. can_execute is hard false.', now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('governance.qa_escalation', 'pmo', 'object',
       '{"enabled": false, "critical_severities": ["critical"], "create_corrective_work_order": true, "escalate_role": "QA_ASSURANCE", "fallback_roles": ["PROJECT_ASSURANCE", "QUALITY_MANAGER"], "can_execute": false}'::jsonb,
       'admin_save_setting', '/settings/approval-limits',
       'QA_ASSURANCE escalation (migration 999713): critical NCR/Snag -> Corrective Work Order -> QA_ASSURANCE escalation; non-critical never escalates.',
       'settings registry qa escalation key (999713)', now(), ARRAY['global'],
       '{"required_keys":["enabled","critical_severities","escalate_role"]}'::jsonb,
       '{"control":"json","section":"pmo/governance","label_en":"QA assurance escalation","label_ar":"تصعيد ضمان الجودة","order":104}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"api","route":"registers","en":"Critical NCR/Snag escalation","ar":"تصعيد عدم المطابقة الحرجة"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- The QA_ASSURANCE position is seeded by #4405 (12711, merged); seed it
-- here too, idempotently, so the escalation works whichever carrier
-- merges first. Assurance profile: view/comment/recommend, never
-- approve or enter the work it assures.
INSERT INTO public.roles (code, name_en, name_ar, description_en, description_ar, team,
                          default_profile_id, default_all_regions, default_all_modules,
                          can_hold_matrix_levels, sort, dashboard_tabs)
SELECT 'QA_ASSURANCE', 'QA Assurance', 'ضمان الجودة',
       'Independent QA assurance: receives critical NCR/Snag escalations, reviews and recommends; never approves or enters the work it assures.',
       'ضمان جودة مستقل: يستقبل تصعيدات عدم المطابقة الحرجة ويراجع ويوصي دون اعتماد أو إدخال.',
       'none'::"TeamKind",
       (SELECT id FROM public.permission_profiles WHERE code = 'assurance_reviewer'),
       false, false, true, 665, ARRAY['pmo','cw','te']
WHERE to_regclass('public.roles') IS NOT NULL
ON CONFLICT (code) DO NOTHING;

-- Link fields: quality -> its Corrective Work Order and escalation
-- state; the work order -> the quality record it corrects
-- (qa_source_key is the idempotency key, defect_record_id the link).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('quality', 'corrective_work_order_id', 'Corrective Work Order', 'أمر العمل التصحيحي', 'text', false, false, true, NULL, true, 'QA escalation', 920),
  ('quality', 'qa_escalation_state', 'QA Escalation', 'تصعيد ضمان الجودة', 'text', false, false, true, NULL, true, 'QA escalation', 921),
  ('corrective_work_orders', 'qa_source_key', 'QA Escalation Key', 'مفتاح تصعيد الجودة', 'text', false, false, true, NULL, false, 'Links', 121)
ON CONFLICT (register_key, code) DO NOTHING;

-- Stored governance settings merged over the safe defaults;
-- can_execute never widens. Fail-closed parse (item 19): only the JSON
-- boolean true enables -- a string such as "yes" never enables and a
-- malformed value never throws inside the approval transaction.
CREATE OR REPLACE FUNCTION public.qa_escalation_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((v -> 'enabled') = 'true'::jsonb, false),
    'critical_severities', CASE WHEN jsonb_typeof(v -> 'critical_severities') = 'array'
                                 THEN v -> 'critical_severities' ELSE '["critical"]'::jsonb END,
    'create_corrective_work_order', CASE WHEN v ? 'create_corrective_work_order'
                                 THEN coalesce((v -> 'create_corrective_work_order') = 'true'::jsonb, false)
                                 ELSE true END,
    'escalate_role', coalesce(nullif(btrim(v ->> 'escalate_role'), ''), 'QA_ASSURANCE'),
    'fallback_roles', CASE WHEN jsonb_typeof(v -> 'fallback_roles') = 'array'
                                 THEN v -> 'fallback_roles'
                                 ELSE '["PROJECT_ASSURANCE", "QUALITY_MANAGER"]'::jsonb END,
    'can_execute', false)
  FROM (SELECT (SELECT value FROM public.settings WHERE key = 'governance.qa_escalation') AS v) s
$$;

-- Current holders of a position (valid assignment window), region-scoped
-- when the record carries a region and the holder is not all-regions.
CREATE OR REPLACE FUNCTION public.qa_role_holders(p_role text, p_region integer) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT a.user_id), '{}'::uuid[])
  FROM public.user_role_assignments a
  JOIN public.roles r ON r.id = a.role_id AND r.code = p_role AND r.is_active
  WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
    AND (p_region IS NULL OR a.all_regions
         OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions g
                    WHERE g.assignment_id = a.id AND g.region_id = p_region))
$$;

-- 1. Settings seed (admin-editable object; never overwrites an admin edit).
UPDATE register_definitions
   SET rules = rules || jsonb_build_object('corrective_escalation', jsonb_build_object(
         'enabled', false,
         'severities', jsonb_build_array('CRITICAL'),
         'record_types', jsonb_build_array('ncr', 'snag'),
         'escalate_to_committee', true,
         'notify_qa', true,
         'qa_role', 'QA_ASSURANCE'))
 WHERE register_key = 'quality'
   AND NOT (rules ? 'corrective_escalation');

-- 2. The one settings reader: code defaults, then register rules
-- (record_types, escalate_to_committee, notify_qa), then the canonical
-- governance.qa_escalation key (enabled, severities,
-- create_corrective_work_order, qa_role, fallback_roles).
CREATE OR REPLACE FUNCTION public.qa_corrective_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE gov jsonb := public.qa_escalation_settings(); base jsonb;
BEGIN
  base := jsonb_build_object(
           'enabled', false, 'severities', jsonb_build_array('CRITICAL'),
           'record_types', jsonb_build_array('ncr', 'snag'),
           'escalate_to_committee', true, 'notify_qa', true,
           'qa_role', 'QA_ASSURANCE')
         || coalesce((SELECT d.rules -> 'corrective_escalation' FROM public.register_definitions d
                       WHERE d.register_key = 'quality'
                         AND jsonb_typeof(d.rules -> 'corrective_escalation') = 'object'), '{}'::jsonb);
  RETURN base || jsonb_build_object(
    'enabled', (gov ->> 'enabled')::boolean,
    'severities', gov -> 'critical_severities',
    'create_corrective_work_order', (gov ->> 'create_corrective_work_order')::boolean,
    'qa_role', gov ->> 'escalate_role',
    'fallback_roles', gov -> 'fallback_roles',
    'can_execute', false);
END $$;

-- 3. Critical NCR/Snag -> Corrective WO -> QA_ASSURANCE escalation.
CREATE OR REPLACE FUNCTION public.qa_corrective_escalate(
  p_op text, p_old public.register_records, p_new public.register_records,
  p_require_approved boolean DEFAULT true) RETURNS void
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
  notify_error text;
  matrix jsonb;
  matrix_forces boolean := false;
  dedupe text := 'qa-corrective:' || src.entity_id::text;
  qa_key text := 'qa-escalation:quality:' || src.entity_id::text;
  role_used text;
  fb text;
  subj jsonb;
BEGIN
  IF p_require_approved AND (p_op <> 'UPDATE' OR src.state <> 'approved'
     OR (p_old IS NOT NULL AND p_old.state = 'approved')) THEN
    RETURN;
  END IF;
  IF src.state = 'voided' THEN RETURN; END IF;
  IF src.register_key <> 'quality' THEN RETURN; END IF;
  IF coalesce(cfg ->> 'enabled', 'false') <> 'true' THEN RETURN; END IF;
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
  -- A closed/verified/cancelled NCR or a passed/closed snag escalates nothing.
  IF lower(coalesce(src.data ->> 'ncr_status', src.data ->> 'status', ''))
       IN ('closed', 'verified', 'cancelled')
     OR lower(coalesce(src.data ->> 'result', '')) IN ('pass', 'passed', 'accepted', 'closed', 'verified') THEN
    RETURN;
  END IF;
  -- Serialize concurrent approvals/door calls for this entity so the
  -- marker check-then-write chain below cannot duplicate the WO,
  -- submission or notification (the Outbox row is deduped by its
  -- UNIQUE dedupe_key; this lock covers the rest).
  PERFORM pg_advisory_xact_lock(hashtextextended(dedupe, 0));
  -- Idempotency marker: one escalation per quality entity, ever.
  IF EXISTS (SELECT 1 FROM public.audit_log a
              WHERE a.action = 'qa_corrective_escalated' AND a.entity_id = src.entity_id::text) THEN
    RETURN;
  END IF;

  -- 1. Corrective WO draft (reuse a manually linked one, never duplicate).
  SELECT * INTO wo FROM public.register_records x
   WHERE x.register_key = 'corrective_work_orders' AND x.state <> 'voided'
     AND (x.data ->> 'defect_record_id' = src.entity_id::text
          OR x.data ->> 'qa_source_key' = qa_key)
     AND NOT EXISTS (SELECT 1 FROM public.register_records n
                      WHERE n.entity_id = x.entity_id AND n.version_no > x.version_no)
   ORDER BY x.created_at LIMIT 1;
  IF wo.id IS NULL AND coalesce(cfg ->> 'create_corrective_work_order', 'true') <> 'false' THEN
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
              'qa_source_key', qa_key,
              'qa_escalation_role', coalesce(nullif(cfg ->> 'qa_role', ''), 'QA_ASSURANCE'),
              'remark', 'Generated from the critical ' || coalesce(src.record_type, 'quality')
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
  role_used := coalesce(nullif(cfg ->> 'qa_role', ''), 'QA_ASSURANCE');
  IF cardinality(qa_ids) = 0 AND jsonb_typeof(cfg -> 'fallback_roles') = 'array' THEN
    FOR fb IN SELECT jsonb_array_elements_text(cfg -> 'fallback_roles') LOOP
      SELECT coalesce(array_agg(DISTINCT u), ARRAY[]::uuid[]) INTO qa_ids
        FROM unnest(public.qa_role_holders(fb, src.region_id)) u
       WHERE u IS DISTINCT FROM src.created_by
         AND u IS DISTINCT FROM src.approved_by;
      IF cardinality(qa_ids) > 0 THEN role_used := fb; EXIT; END IF;
    END LOOP;
  END IF;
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
      notify_error := SQLERRM;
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
    'corrective_work_order_id', wo.id::text,
    'corrective_work_order_entity_id', wo.entity_id::text,
    'qa_source_key', qa_key,
    'qa_role', coalesce(nullif(cfg ->> 'qa_role', ''), 'QA_ASSURANCE'),
    'notified_role', role_used,
    'can_execute', false,
    'qa_holder_ids', to_jsonb(qa_ids), 'qa_notified', notified,
    'qa_notify_error', notify_error,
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
  -- Marker first: updating the quality record below re-enters the
  -- register trigger in this same transaction; the audit row must
  -- already exist so the nested call sees the idempotency marker and
  -- returns instead of escalating recursively.
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('qa_corrective_escalated', 'register_record', src.entity_id::text, subj,
          'Critical NCR/Snag opened a Corrective WO and escalated to QA_ASSURANCE (migration 999713).');
  UPDATE public.register_records
     SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
           'corrective_work_order_id', coalesce(wo.entity_id::text, ''),
           'qa_escalation_state', 'escalated:' || role_used),
         updated_at = now()
   WHERE id = src.id;
  -- One emit, one dedupe: automation_emit_event keys the Outbox row
  -- by subject.occurrence_key when present (4297/99958), so dedupe is
  -- the canonical key and the 12711 manual door raised with the same
  -- occurrence_key lands on the same single Outbox row (its
  -- 'qa-critical:' prefix only derives its p_dedupe argument, which
  -- occurrence_key overrides). The emit goes only through
  -- automation_emit_event (its OFF/tower gates govern). A failure
  -- never breaks the approval transaction (the 999711 trigger-fold
  -- pattern) and is never silent: it is audited for re-raise through
  -- the manual door with the same occurrence_key.
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.automation_emit_event('quality', 'qa_critical_violation', subj, dedupe);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('qa_corrective_outbox_failed', 'register_record', src.entity_id::text,
              subj || jsonb_build_object('error', SQLERRM),
              'Outbox emit failed for the QA corrective escalation (migration 999713); re-raise via qa_assurance_escalate_critical with the same occurrence_key.');
    END;
  ELSE
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('qa_corrective_outbox_failed', 'register_record', src.entity_id::text,
            subj || jsonb_build_object('error', 'automation_emit_event missing'),
            'Outbox emit failed for the QA corrective escalation (migration 999713); re-raise via qa_assurance_escalate_critical with the same occurrence_key.');
  END IF;
END $$;


-- Approval fold entry: only the final-approval transition escalates here.
CREATE OR REPLACE FUNCTION public.qa_corrective_on_register_change(
  p_op text, p_old public.register_records, p_new public.register_records) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.qa_corrective_escalate(p_op, p_old, p_new, true);
END $$;

-- The escalation door (folded #4445): the raise-NCR API path calls this
-- the moment a critical NCR is raised; verdicts mirror
-- qa-escalation.rules.ts. Idempotent per quality entity: a repeat call
-- answers the existing work order and writes nothing new.
CREATE OR REPLACE FUNCTION public.qa_escalate_record(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  q public.register_records%ROWTYPE;
  cfg jsonb := public.qa_corrective_settings();
  sev text; st text; wo public.register_records%ROWTYPE; already boolean; done boolean;
BEGIN
  SELECT * INTO q FROM public.register_records
   WHERE id = p_record OR entity_id = p_record
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF q.register_key <> 'quality' OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(
                CASE WHEN jsonb_typeof(cfg -> 'record_types') = 'array'
                     THEN cfg -> 'record_types' ELSE '["ncr","snag"]'::jsonb END) t
        WHERE lower(t) = lower(coalesce(q.record_type, ''))) THEN
    RETURN jsonb_build_object('escalated', false, 'reason', 'not_ncr_or_snag', 'can_execute', false);
  END IF;
  IF coalesce(cfg ->> 'enabled', 'false') <> 'true' THEN
    RETURN jsonb_build_object('escalated', false, 'reason', 'disabled', 'can_execute', false);
  END IF;
  sev := lower(btrim(coalesce(q.data ->> 'severity', '')));
  st := lower(btrim(coalesce(q.data ->> 'ncr_status', q.data ->> 'status', '')));
  IF st IN ('closed', 'verified', 'cancelled') OR q.state = 'voided'
     OR lower(coalesce(q.data ->> 'result', '')) IN ('pass', 'passed', 'accepted', 'closed', 'verified') THEN
    RETURN jsonb_build_object('escalated', false, 'reason', 'closed', 'can_execute', false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(cfg -> 'severities') = 'array'
                        THEN cfg -> 'severities' ELSE '["critical"]'::jsonb END) x
                  WHERE lower(btrim(x)) = sev) THEN
    RETURN jsonb_build_object('escalated', false, 'reason', 'not_critical',
                              'severity', sev, 'can_execute', false);
  END IF;
  already := EXISTS (SELECT 1 FROM public.audit_log a
                      WHERE a.action = 'qa_corrective_escalated'
                        AND a.entity_id = q.entity_id::text);
  PERFORM public.qa_corrective_escalate('UPDATE', NULL, q, false);
  SELECT * INTO wo FROM public.register_records x
   WHERE x.register_key = 'corrective_work_orders' AND x.state <> 'voided'
     AND (x.data ->> 'defect_record_id' = q.entity_id::text
          OR x.data ->> 'qa_source_key' = 'qa-escalation:quality:' || q.entity_id::text)
   ORDER BY x.created_at LIMIT 1;
  done := EXISTS (SELECT 1 FROM public.audit_log a
                   WHERE a.action = 'qa_corrective_escalated'
                     AND a.entity_id = q.entity_id::text);
  RETURN jsonb_build_object(
    'escalated', done, 'already', already,
    'reason', CASE WHEN done THEN 'critical_' || q.record_type ELSE 'not_escalated' END,
    'severity', sev, 'quality_record_id', q.id,
    'corrective_work_order_id', wo.id,
    'corrective_work_order_entity_id', wo.entity_id,
    'escalate_role', coalesce(nullif(cfg ->> 'qa_role', ''), 'QA_ASSURANCE'),
    'can_execute', false);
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
                           'qa_corrective_escalate(text,public.register_records,public.register_records,boolean)',
                           'qa_corrective_on_register_change(text,public.register_records,public.register_records)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['qa_escalation_settings()', 'qa_role_holders(text,integer)',
                           'qa_escalate_record(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('qa_corrective_escalation_applied', 'workflow', NULL,
        jsonb_build_object('migration', '999713', 'qa_role', 'QA_ASSURANCE'),
        'Critical NCR/Snag to Corrective WO to QA_ASSURANCE escalation over steering_committees, authority_matrix and the Outbox (migration 999713).');
