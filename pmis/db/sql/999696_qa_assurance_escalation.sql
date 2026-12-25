-- 999696_qa_assurance_escalation: QA_ASSURANCE escalation in fact (gap 6,
-- 2026-12-25), beyond the role seed in #4405 and the routing in #4415.
-- Mirror: db/sql/999696_qa_assurance_escalation.sql (kept byte-identical).
--
-- A critical NCR/Snag (quality register, record_type ncr/snag, severity in
-- the configured critical list) automatically:
--   1. opens/links ONE Corrective Work Order in the existing
--      corrective_work_orders register (idempotent by qa_source_key =
--      'qa-escalation:quality:<entity_id>'; the quality record links back
--      through corrective_work_order_id),
--   2. escalates to every current holder of the QA_ASSURANCE position
--      (user_role_assignments over roles; PROJECT_ASSURANCE then
--      QUALITY_MANAGER are the named fallbacks while QA_ASSURANCE has no
--      holder) through the one central notifications unit, and
--   3. writes one transactional Outbox row (automation_event_outbox,
--      dedupe qa-escalation:quality:<entity_id>) carrying every link.
-- Non-critical severities, closed/verified NCRs and non-NCR/Snag records
-- never escalate. Entry points: the qa_escalate_record() door (called by
-- the raise-NCR API path the moment a critical NCR is raised) and an AFTER
-- trigger on final approval, so no approval path can skip it. No parallel
-- register, table, engine or committee; AI never escalates/closes/approves
-- (can_execute=false is hard in the settings and in every payload; a human
-- QA holder acts on the work order -- HITL). Settings:
-- governance.qa_escalation, safe defaults on. Additive, SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);

-- Settings (one settings-engine key, safe defaults: escalation on).
DO $$
BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    INSERT INTO public.settings (key, value, description, updated_at) VALUES
      ('governance.qa_escalation',
       '{"enabled": true, "critical_severities": ["critical"], "create_corrective_work_order": true, "escalate_role": "QA_ASSURANCE", "fallback_roles": ["PROJECT_ASSURANCE", "QUALITY_MANAGER"], "can_execute": false}'::jsonb,
       'QA_ASSURANCE escalation (999696): a critical NCR/Snag opens/links one Corrective Work Order and escalates to QA_ASSURANCE holders (fallbacks PROJECT_ASSURANCE, QUALITY_MANAGER). Non-critical never escalates. can_execute is hard false.', now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('governance.qa_escalation', 'pmo', 'object',
       '{"enabled": true, "critical_severities": ["critical"], "create_corrective_work_order": true, "escalate_role": "QA_ASSURANCE", "fallback_roles": ["PROJECT_ASSURANCE", "QUALITY_MANAGER"], "can_execute": false}'::jsonb,
       'admin_save_setting', '/settings/approval-limits',
       'QA_ASSURANCE escalation (migration 999696): critical NCR/Snag -> Corrective Work Order -> QA_ASSURANCE escalation; non-critical never escalates.',
       'settings registry qa escalation key (999696)', now(), ARRAY['global'],
       '{"required_keys":["enabled","critical_severities","escalate_role"]}'::jsonb,
       '{"control":"json","section":"pmo/governance","label_en":"QA assurance escalation","label_ar":"تصعيد ضمان الجودة","order":104}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"api","route":"registers","en":"Critical NCR/Snag escalation","ar":"تصعيد عدم المطابقة الحرجة"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- The QA_ASSURANCE position itself is seeded by #4405 (12711); seed it here
-- too, idempotently, so this escalation works whichever carrier merges
-- first. Assurance profile: view/comment/recommend, never approve or enter.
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

-- Link fields: quality -> its Corrective Work Order and escalation state;
-- the work order -> the quality record it corrects (qa_source_key is the
-- idempotency key, defect_record_id is the existing declared link).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('quality', 'corrective_work_order_id', 'Corrective Work Order', 'أمر العمل التصحيحي', 'text', false, false, true, NULL, true, 'QA escalation', 920),
  ('quality', 'qa_escalation_state', 'QA Escalation', 'تصعيد ضمان الجودة', 'text', false, false, true, NULL, true, 'QA escalation', 921),
  ('corrective_work_orders', 'qa_source_key', 'QA Escalation Key', 'مفتاح تصعيد الجودة', 'text', false, false, true, NULL, false, 'Links', 121)
ON CONFLICT (register_key, code) DO NOTHING;

-- Stored settings merged over the safe defaults; can_execute never widens.
CREATE OR REPLACE FUNCTION public.qa_escalation_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'critical_severities', coalesce(v -> 'critical_severities', '["critical"]'::jsonb),
    'create_corrective_work_order', coalesce((v ->> 'create_corrective_work_order')::boolean, true),
    'escalate_role', coalesce(nullif(btrim(v ->> 'escalate_role'), ''), 'QA_ASSURANCE'),
    'fallback_roles', coalesce(v -> 'fallback_roles', '["PROJECT_ASSURANCE", "QUALITY_MANAGER"]'::jsonb),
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

-- The escalation door. Idempotent per quality entity: a repeat call answers
-- the existing work order and writes no second notification or Outbox row.
CREATE OR REPLACE FUNCTION public.qa_escalate_record(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  q public.register_records%ROWTYPE;
  cfg jsonb := public.qa_escalation_settings();
  sev text; st text; key text; cwo_id uuid; cwo_entity uuid;
  holders uuid[] := '{}'; role_used text; fb text; u uuid;
  code text; notified int := 0;
BEGIN
  SELECT * INTO q FROM public.register_records
   WHERE id = p_record OR entity_id = p_record
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF q.register_key <> 'quality' OR coalesce(q.record_type, '') NOT IN ('ncr', 'snag') THEN
    RETURN jsonb_build_object('escalated', false, 'reason', 'not_ncr_or_snag', 'can_execute', false);
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    RETURN jsonb_build_object('escalated', false, 'reason', 'disabled', 'can_execute', false);
  END IF;
  sev := lower(btrim(coalesce(q.data ->> 'severity', '')));
  st := lower(btrim(coalesce(q.data ->> 'ncr_status', q.data ->> 'status', '')));
  IF st IN ('closed', 'verified', 'cancelled') OR q.state = 'voided' THEN
    RETURN jsonb_build_object('escalated', false, 'reason', 'closed', 'can_execute', false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(cfg -> 'critical_severities') x
                 WHERE lower(btrim(x)) = sev) THEN
    RETURN jsonb_build_object('escalated', false, 'reason', 'not_critical', 'severity', sev,
                              'can_execute', false);
  END IF;

  key := 'qa-escalation:quality:' || q.entity_id::text;
  code := coalesce(nullif(btrim(q.data ->> 'record_code'), ''), left(q.entity_id::text, 8));

  -- One Corrective Work Order, linked both ways.
  SELECT id, entity_id INTO cwo_id, cwo_entity FROM public.register_records
   WHERE register_key = 'corrective_work_orders' AND state <> 'voided'
     AND data ->> 'qa_source_key' = key
   ORDER BY version_no DESC LIMIT 1;
  IF cwo_id IS NULL AND coalesce((cfg ->> 'create_corrective_work_order')::boolean, true) THEN
    cwo_entity := gen_random_uuid();
    INSERT INTO public.register_records
      (id, entity_id, version_no, is_current, register_key, record_type, site_id, region_id,
       is_global, state, current_level, levels_required, data, source, created_by)
    VALUES
      (gen_random_uuid(), cwo_entity, 1, false, 'corrective_work_orders', NULL,
       q.site_id, q.region_id, q.is_global, 'entry', 1, 2,
       jsonb_build_object(
         'wo_no', left('CWO-' || code, 100),
         'title', left('Corrective work order for critical ' || q.record_type || ' ' || code, 300),
         'description', coalesce(q.data ->> 'description', ''),
         'work_type', 'Corrective', 'source', 'Defect', 'priority', 'Critical',
         'status', 'Reported', 'reported_date', to_char(current_date, 'YYYY-MM-DD'),
         'defect_record_id', q.entity_id::text, 'qa_source_key', key,
         'qa_escalation_role', cfg ->> 'escalate_role'),
       'automation', public.app_actor())
    RETURNING id INTO cwo_id;
  END IF;

  -- Escalate to QA_ASSURANCE holders, else the named fallbacks in order.
  role_used := cfg ->> 'escalate_role';
  holders := public.qa_role_holders(role_used, q.region_id);
  IF coalesce(array_length(holders, 1), 0) = 0 THEN
    FOR fb IN SELECT jsonb_array_elements_text(cfg -> 'fallback_roles') LOOP
      holders := public.qa_role_holders(fb, q.region_id);
      IF coalesce(array_length(holders, 1), 0) > 0 THEN role_used := fb; EXIT; END IF;
    END LOOP;
  END IF;

  -- Exactly once: the Outbox dedupe row is the escalation receipt; only
  -- the call that writes it notifies the holders.
  INSERT INTO public.automation_event_outbox (source, event, subject, dedupe_key)
  VALUES ('quality', 'qa_assurance_escalated',
          jsonb_build_object(
            'occurrence_key', key, 'quality_record_id', q.id, 'quality_entity_id', q.entity_id,
            'record_type', q.record_type, 'record_code', code, 'severity', sev,
            'site_id', q.site_id, 'region_id', q.region_id,
            'corrective_work_order_id', cwo_id, 'corrective_work_order_entity_id', cwo_entity,
            'escalate_role', cfg ->> 'escalate_role', 'notified_role', role_used,
            'holder_ids', to_jsonb(holders), 'can_execute', false),
          key)
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF FOUND THEN
    FOREACH u IN ARRAY holders LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (u, 'in_app', 'qa_assurance_escalation',
              'Critical ' || upper(q.record_type) || ' ' || code || ' escalated to ' || role_used,
              'A critical quality record opened a Corrective Work Order and needs QA assurance review. No automatic closure or approval.',
              '/registers/quality/' || q.id::text);
      notified := notified + 1;
    END LOOP;
    UPDATE public.register_records
       SET data = data || jsonb_build_object(
             'corrective_work_order_id', coalesce(cwo_entity::text, ''),
             'qa_escalation_state', 'escalated:' || role_used),
           updated_at = now()
     WHERE id = q.id;
    PERFORM public.log_audit_write('qa_assurance_escalated', 'register_record', q.id::text, NULL,
      jsonb_build_object('record_code', code, 'severity', sev, 'role', role_used,
                         'holders', notified, 'corrective_work_order_id', cwo_id),
      'Critical NCR/Snag QA_ASSURANCE escalation (999696).');
  END IF;

  RETURN jsonb_build_object(
    'escalated', true, 'reason', 'critical_' || q.record_type, 'severity', sev,
    'quality_record_id', q.id, 'corrective_work_order_id', cwo_id,
    'corrective_work_order_entity_id', cwo_entity,
    'escalate_role', cfg ->> 'escalate_role', 'notified_role', role_used,
    'holders_notified', notified, 'can_execute', false);
END $$;

-- Approval-path trigger: a critical NCR/Snag that reaches final approval
-- through any door escalates in the same transaction. The recursion guard
-- stops the link-back update inside qa_escalate_record re-firing it.
CREATE OR REPLACE FUNCTION public.qa_escalate_on_approval() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  PERFORM public.qa_escalate_record(NEW.id);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS qa_escalate_on_approval_trg ON public.register_records;
CREATE TRIGGER qa_escalate_on_approval_trg
  AFTER UPDATE OF state ON public.register_records
  FOR EACH ROW
  WHEN (NEW.register_key = 'quality' AND NEW.record_type IN ('ncr', 'snag')
        AND NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION public.qa_escalate_on_approval();

DO $$ DECLARE f text; r text; BEGIN
  FOREACH f IN ARRAY ARRAY['qa_escalation_settings()', 'qa_role_holders(text,integer)',
                           'qa_escalate_record(uuid)', 'qa_escalate_on_approval()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

DO $$
BEGIN
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('qa_assurance_escalation_applied', 'workflow', NULL,
            jsonb_build_object('migration', 999696, 'settings_key', 'governance.qa_escalation'),
            'QA_ASSURANCE escalation: critical NCR/Snag -> Corrective Work Order -> QA holders (migration 999696).');
  END IF;
END $$;
