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

-- AUTO batch1c 12845 appended body (same final definitions as 12845_qa_auto_loops)
-- appended here so a fresh install in byte order ends with them;
-- 12845 is the guarded forward path on an upgraded database.
-- 12845_qa_auto_loops: AUTO-15 on carrier #4448.
-- cwo_closes_defect: an approved corrective work order whose status is
-- Closed/Verified with an independent verifier (verifier_ref differs
-- from executor_ref/assignee) opens a new version of the linked quality
-- record at ncr_status 'Pending verification' -- or 'Closed' when
-- quality.auto_close_on_verified is on. Without verifier evidence
-- nothing closes.
-- Quality approved -> corrective draft for every configured severity
-- (corrective_severities, default all) behind corrective_draft_enabled
-- OFF; escalation severities stay critical-only and keep the 999713
-- chain. The snags table emits quality.snag_created/updated/closed
-- through automation_emit_event (one emitter; the register snag.*
-- pattern of #4526 is not duplicated here).
-- Settings live in governance.qa_escalation (new keys OFF) and the
-- qa_escalation screen section reads/writes that key.
-- Byte order runs 12845 before 999713 on a fresh install: guarded body,
-- same final doors appended to 999713.
-- Mirror: db/sql/12845_qa_auto_loops.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- Settings reader replacement: corrective draft + auto-close keys, OFF.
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
    'corrective_draft_enabled', coalesce((v -> 'corrective_draft_enabled') = 'true'::jsonb, false),
    'corrective_severities', CASE WHEN jsonb_typeof(v -> 'corrective_severities') = 'array'
                                 THEN v -> 'corrective_severities'
                                 ELSE '["critical","high","medium","low"]'::jsonb END,
    'auto_close_on_verified', coalesce((v -> 'auto_close_on_verified') = 'true'::jsonb, false),
    'can_execute', false)
  FROM (SELECT (SELECT value FROM public.settings WHERE key = 'governance.qa_escalation') AS v) s
$$;
UPDATE public.settings_registry
   SET default_value = coalesce(default_value, '{}'::jsonb) || jsonb_build_object(
         'corrective_draft_enabled', false,
         'corrective_severities', '["critical","high","medium","low"]'::jsonb,
         'auto_close_on_verified', false),
       screen = '/settings/qa-escalation',
       updated_at = now()
 WHERE key = 'governance.qa_escalation'
   AND to_regclass('public.settings_registry') IS NOT NULL;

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
    'corrective_draft_enabled', (gov ->> 'corrective_draft_enabled')::boolean,
    'corrective_severities', gov -> 'corrective_severities',
    'auto_close_on_verified',
      coalesce((gov ->> 'auto_close_on_verified')::boolean, false)
      OR coalesce((base ->> 'auto_close_on_verified')::boolean, false),
    'can_execute', false);
END $$;

-- Quality approved -> corrective draft, every configured severity.
-- Escalation severities keep the 999713 chain (which also creates the
-- draft); this door only adds the non-escalation severities, deduped by
-- the same qa_source_key.
CREATE OR REPLACE FUNCTION public.qa_corrective_draft_ensure(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.qa_corrective_settings();
  src public.register_records%ROWTYPE; wo public.register_records%ROWTYPE;
  sev text; qa_key text;
BEGIN
  SELECT * INTO src FROM public.register_records
   WHERE id = p_record OR entity_id = p_record
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce((cfg ->> 'corrective_draft_enabled')::boolean, false) THEN
    RETURN jsonb_build_object('created', false, 'skipped', 'corrective_draft_off',
      'can_execute', false);
  END IF;
  IF src.register_key <> 'quality' OR src.state <> 'approved' THEN
    RETURN jsonb_build_object('created', false, 'skipped', 'not_approved_quality',
      'can_execute', false);
  END IF;
  sev := lower(btrim(coalesce(src.data ->> 'severity', '')));
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(cfg -> 'corrective_severities') = 'array'
                        THEN cfg -> 'corrective_severities'
                        ELSE '["critical","high","medium","low"]'::jsonb END) x
                  WHERE lower(btrim(x)) = sev) THEN
    RETURN jsonb_build_object('created', false, 'skipped', 'severity_not_configured',
      'severity', sev, 'can_execute', false);
  END IF;
  IF lower(coalesce(src.data ->> 'ncr_status', src.data ->> 'status', ''))
       IN ('closed', 'verified', 'cancelled') THEN
    RETURN jsonb_build_object('created', false, 'skipped', 'closed',
      'can_execute', false);
  END IF;
  qa_key := 'qa-escalation:quality:' || src.entity_id::text;
  PERFORM pg_advisory_xact_lock(hashtextextended(qa_key, 0));
  SELECT * INTO wo FROM public.register_records x
   WHERE x.register_key = 'corrective_work_orders' AND x.state <> 'voided'
     AND (x.data ->> 'defect_record_id' = src.entity_id::text
          OR x.data ->> 'qa_source_key' = qa_key)
   ORDER BY x.created_at LIMIT 1;
  IF wo.id IS NOT NULL THEN
    RETURN jsonb_build_object('created', false, 'existing', wo.entity_id,
      'can_execute', false);
  END IF;
  INSERT INTO public.register_records
    (entity_id, register_key, record_type, site_id, region_id, is_global,
     is_current, state, created_by, data, custom, source)
  VALUES (gen_random_uuid(), 'corrective_work_orders', NULL, src.site_id,
     src.region_id, src.site_id IS NULL, true, 'entry', NULL,
     jsonb_build_object(
       'wo_no', 'CWO-' || coalesce(nullif(btrim(src.data ->> 'record_code'), ''),
                                    substr(src.entity_id::text, 1, 8)),
       'title', left('Corrective work: ' || coalesce(
         nullif(btrim(src.data ->> 'description'), ''),
         nullif(btrim(src.data ->> 'record_code'), ''),
         sev || ' ' || coalesce(src.record_type, 'quality') || ' record'), 300),
       'description', coalesce(src.data ->> 'description', ''),
       'work_type', 'Corrective', 'source', 'Defect',
       'priority', CASE sev WHEN 'critical' THEN 'Critical' WHEN 'high' THEN 'High'
                            WHEN 'low' THEN 'Low' ELSE 'Medium' END,
       'status', 'Reported', 'reported_date', current_date::text,
       'defect_record_id', src.entity_id::text, 'qa_source_key', qa_key,
       'remark', 'Generated from the approved ' || coalesce(src.record_type, 'quality')
                 || ' record (AUTO-15).'),
     jsonb_build_object('qa_auto', jsonb_build_object('dedupe', qa_key)),
     'automation')
  RETURNING * INTO wo;
  UPDATE public.register_records
     SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
           'corrective_work_order_id', wo.entity_id::text),
         updated_at = now()
   WHERE id = src.id AND coalesce(data ->> 'corrective_work_order_id', '') = '';
  RETURN jsonb_build_object('created', true, 'work_order_entity_id', wo.entity_id,
    'can_execute', false);
END $$;

-- CWO verified/closed by an independent verifier -> defect version.
CREATE OR REPLACE FUNCTION public.cwo_closes_defect(p_cwo uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.qa_corrective_settings();
  cwo public.register_records%ROWTYPE; q public.register_records%ROWTYPE;
  verifier text; executor text; auto_close boolean; new_state text;
  rid uuid; who uuid; marker text;
BEGIN
  SELECT * INTO cwo FROM public.register_records
   WHERE id = p_cwo OR entity_id = p_cwo
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cwo.register_key <> 'corrective_work_orders' OR cwo.state <> 'approved'
     OR lower(coalesce(cwo.data ->> 'status', '')) NOT IN ('closed', 'verified') THEN
    RETURN jsonb_build_object('closed', false, 'skipped', 'cwo_not_approved_closed',
      'can_execute', false);
  END IF;
  verifier := nullif(btrim(coalesce(cwo.data ->> 'verifier_ref',
    cwo.data ->> 'verified_by', cwo.data ->> 'verifier_id', '')), '');
  executor := nullif(btrim(coalesce(cwo.data ->> 'executor_ref',
    cwo.data ->> 'assignee_ref', cwo.data ->> 'executor_id',
    cwo.data ->> 'assigned_to', '')), '');
  IF verifier IS NULL OR (executor IS NOT NULL AND lower(verifier) = lower(executor)) THEN
    RETURN jsonb_build_object('closed', false,
      'skipped', 'independent_verifier_missing', 'can_execute', false);
  END IF;
  SELECT * INTO q FROM public.register_records x
   WHERE x.register_key = 'quality' AND x.state <> 'voided' AND x.is_current
     AND (x.entity_id::text = coalesce(cwo.data ->> 'defect_record_id', '')
          OR 'qa-escalation:quality:' || x.entity_id::text
             = coalesce(cwo.data ->> 'qa_source_key', ''))
   ORDER BY x.version_no DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('closed', false, 'skipped', 'defect_not_linked',
      'can_execute', false);
  END IF;
  marker := 'cwo-closes:' || cwo.entity_id::text || ':' || q.entity_id::text;
  PERFORM pg_advisory_xact_lock(hashtextextended(marker, 0));
  IF EXISTS (SELECT 1 FROM public.register_records x
              WHERE x.entity_id = q.entity_id
                AND x.custom -> 'qa_auto' ->> 'dedupe' = marker) THEN
    RETURN jsonb_build_object('closed', false, 'existing', q.entity_id,
      'can_execute', false);
  END IF;
  auto_close := coalesce((cfg ->> 'auto_close_on_verified')::boolean, false);
  new_state := CASE WHEN auto_close THEN 'approved' ELSE 'entry' END;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  INSERT INTO public.register_records
    (entity_id, register_key, record_type, site_id, region_id, is_global,
     is_current, state, current_level, levels_required, version_no, data,
     custom, created_by, approved_by, approved_at, level_opened_at, source)
  VALUES (q.entity_id, q.register_key, q.record_type, q.site_id, q.region_id,
     q.is_global, auto_close, new_state, 1, q.levels_required,
     q.version_no + 1,
     coalesce(q.data, '{}'::jsonb) || jsonb_build_object(
       'ncr_status', CASE WHEN auto_close THEN 'Closed'
                          ELSE 'Pending verification' END,
       'status', CASE WHEN auto_close THEN 'Closed'
                      ELSE 'Pending verification' END,
       'corrective_work_order_id', cwo.entity_id::text,
       'qa_escalation_state', CASE WHEN auto_close THEN 'closed_by_cwo'
                                   ELSE 'pending_verification' END),
     coalesce(q.custom, '{}'::jsonb) || jsonb_build_object(
       'qa_auto', jsonb_build_object('dedupe', marker,
         'cwo_entity_id', cwo.entity_id::text, 'verifier_ref', verifier)),
     who, CASE WHEN auto_close THEN who END,
     CASE WHEN auto_close THEN now() END, now(), 'automation')
  RETURNING id INTO rid;
  IF auto_close THEN
    UPDATE public.register_records SET is_current = false, updated_at = now()
     WHERE entity_id = q.entity_id AND id <> rid AND is_current;
  END IF;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, $3, false, false)'
      USING rid, who, new_state;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('cwo_closes_defect', 'register_record', q.entity_id::text,
    jsonb_build_object('cwo_entity_id', cwo.entity_id, 'auto_close', auto_close,
      'verifier_ref', verifier, 'can_execute', false),
    'AUTO-15 (12845): verified corrective work order moved the defect to '
    || CASE WHEN auto_close THEN 'Closed.' ELSE 'Pending verification.' END);
  RETURN jsonb_build_object('closed', auto_close,
    'pending_verification', NOT auto_close, 'quality_entity_id', q.entity_id,
    'version_id', rid, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.qa_auto_loops_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.register_key = 'quality' AND NEW.state = 'approved'
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'approved') THEN
    PERFORM public.qa_corrective_draft_ensure(NEW.entity_id);
  ELSIF NEW.register_key = 'corrective_work_orders' AND NEW.state = 'approved'
     AND lower(coalesce(NEW.data ->> 'status', '')) IN ('closed', 'verified')
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'approved'
          OR lower(coalesce(OLD.data ->> 'status', ''))
             IS DISTINCT FROM lower(coalesce(NEW.data ->> 'status', ''))) THEN
    PERFORM public.cwo_closes_defect(NEW.entity_id);
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_records') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'qa_auto_loops_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER qa_auto_loops_trg
      AFTER INSERT OR UPDATE OF state, data ON public.register_records
      FOR EACH ROW EXECUTE FUNCTION public.qa_auto_loops_trg();
  END IF;
END $$;

-- Snags table -> quality.snag_* through the one emit door.
CREATE OR REPLACE FUNCTION public.qa_snag_emit_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; subj jsonb; dedupe text; r jsonb := to_jsonb(NEW);
BEGIN
  ev := CASE WHEN TG_OP = 'INSERT' THEN 'quality.snag_created'
             WHEN lower(coalesce(r ->> 'status', '')) = 'closed'
               AND lower(coalesce(to_jsonb(OLD) ->> 'status', '')) <> 'closed'
               THEN 'quality.snag_closed'
             ELSE 'quality.snag_updated' END;
  dedupe := 'quality:' || ev || ':' || (r ->> 'id') || ':'
            || md5(r::text);
  subj := jsonb_build_object('snag_id', r ->> 'id', 'site_id', r ->> 'site_id',
    'region_id', r ->> 'region_id', 'severity', r ->> 'severity',
    'status', r ->> 'status', 'scope', r ->> 'scope',
    'register_entity_id', r ->> 'register_entity_id',
    'occurrence_key', dedupe, 'can_execute', false);
  BEGIN
    IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
      PERFORM public.automation_emit_event('quality', ev, subj, dedupe);
    ELSE
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES (dedupe, 'quality', ev, subj,
              public.automation_event_subject_key(subj, dedupe))
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('quality_snag_emit_failed', 'snag', r ->> 'id',
      subj || jsonb_build_object('error', SQLERRM),
      'AUTO-15 (12845): snag emit failed; the write itself stands.');
  END;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.snags') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'qa_snag_emit_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER qa_snag_emit_trg
      AFTER INSERT OR UPDATE ON public.snags
      FOR EACH ROW EXECUTE FUNCTION public.qa_snag_emit_trg();
  END IF;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['qa_escalation_settings()', 'qa_corrective_settings()',
      'qa_corrective_draft_ensure(uuid)', 'cwo_closes_defect(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['qa_auto_loops_trg()', 'qa_snag_emit_trg()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;

