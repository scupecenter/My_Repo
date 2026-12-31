-- 202612310605_pmo_gate_executions_plc_tick (PMO-03, PMO-11, PMO-12, PMO-14,
-- PMO-01/02 nav): gate executions json door; gate decision notify carries
-- a deep link and applies kill/hold at once when
-- pmo.path gates.kill_requires_manual_execution is false;
-- plc_governance_tick_run() hourly escalation (never approves);
-- delegation expiry notices 3 days before end; job_registry seeds;
-- nav catalogue rows; readiness On-Air guard while enforcement is on.
-- Mirror: db/sql byte-identical. RESET: setting/nav KEEP.
CREATE OR REPLACE FUNCTION public.pmo_gate_executions_json(p_state text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', q.id, 'decision_id', q.decision_id, 'subject_kind', q.subject_kind,
      'subject_id', q.subject_id, 'requested_action', q.requested_action,
      'state', q.state, 'requested_by', q.requested_by,
      'requested_at', q.requested_at, 'gate_key', d.gate_key,
      'decision', d.decision, 'note', d.note, 'evidence', d.evidence)
      ORDER BY q.requested_at)
    FROM public.pmo_gate_execution_queue q
    LEFT JOIN public.pmo_stage_gate_decisions d ON d.id = q.decision_id
    WHERE p_state IS NULL OR q.state = p_state), '[]'::jsonb));
END $$;

INSERT INTO job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('plc_governance', 'PLC governance escalation', 'تصعيد حوكمة PLC', 'hourly', true),
  ('pmo_control_tower', 'PMO control tower scan', 'مسح برج تحكم PMO', 'hourly', true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('pmo_control', 'registers',
   (SELECT COALESCE(MAX(ord), 0) + 1 FROM nav_item_catalogue WHERE default_group = 'registers'), '202612310605'),
  ('pmo_strategies', 'registers',
   (SELECT COALESCE(MAX(ord), 0) + 2 FROM nav_item_catalogue WHERE default_group = 'registers'), '202612310605')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.readiness', '{"enforce_on_air":false}'::jsonb,
  'Readiness enforcement (202612310605): block On-Air until ready. Off by default.', NULL, now())
ON CONFLICT (key) DO NOTHING;

-- PLC governance hourly tick: escalate due decisions by the stored steps;
-- timeout_approves stays false; the step target is notified.
CREATE OR REPLACE FUNCTION public.plc_governance_tick_run() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE state jsonb; steps jsonb; due jsonb; item jsonb; step jsonb;
  escalated int := 0; elapsed numeric; chosen text; recips uuid[];
BEGIN
  state := public.pmo_plc_governance_settings_state();
  IF NOT coalesce((state -> 'settings' ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'plc_governance_off', 'escalated', 0);
  END IF;
  steps := coalesce(state -> 'settings' -> 'escalation' -> 'steps', '[]'::jsonb);
  due := public.plc_gov_tick();
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  FOR item IN SELECT * FROM jsonb_array_elements(coalesce(due -> 'due', '[]'::jsonb)) LOOP
    elapsed := extract(epoch FROM (now() - (item ->> 'opened_at')::timestamptz)) / 3600.0;
    chosen := NULL;
    FOR step IN SELECT * FROM jsonb_array_elements(steps) LOOP
      IF elapsed >= coalesce((step ->> 'after_hours')::numeric, 0) THEN
        chosen := step ->> 'step';
      END IF;
    END LOOP;
    IF chosen IS NULL OR chosen = (item ->> 'escalation_step') THEN CONTINUE; END IF;
    PERFORM public.plc_decision_settle((item ->> 'id')::uuid, 'escalated',
      jsonb_build_object('escalation', jsonb_build_object('step', chosen),
        'timeout_approves', false), chosen);
    escalated := escalated + 1;
    IF coalesce(array_length(recips, 1), 0) > 0 THEN
      PERFORM public.notify_emit(recips, 'plc_governance_escalation',
        left('PLC governance escalation: ' || chosen, 200),
        left('A PLC governance decision escalated to ' || chosen
          || '. Open /steering-committee to act. A timeout never approves.', 2000),
        NULL, NULL, NULL, 'pmo', 'title', NULL);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('status', 'done', 'escalated', escalated, 'timeout_approves', false);
END $$;

-- Delegation expiry notice, 3 days before end, once per delegation/day.
CREATE OR REPLACE FUNCTION public.pmo_delegation_expiry_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE notified int := 0; r record; recips uuid[];
BEGIN
  IF to_regclass('public.plc_delegations') IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'delegations_not_merged', 'notified', 0);
  END IF;
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  BEGIN
    FOR r IN EXECUTE $q$
      SELECT id, delegator_id, delegate_id, valid_to FROM public.plc_delegations
      WHERE valid_to::date BETWEEN now()::date AND now()::date + 3
        AND coalesce(status, 'active') = 'active' $q$
    LOOP
      IF coalesce(array_length(recips, 1), 0) > 0 THEN
        PERFORM public.notify_emit(recips, 'pmo_delegation_expiry',
          'Delegation expiring soon',
          left('A delegation expires on ' || r.valid_to::text
            || '. Open /steering-committee to renew or revoke.', 2000),
          NULL, NULL, NULL, 'pmo', 'title', NULL);
        notified := notified + 1;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', left(SQLERRM, 200), 'notified', notified);
  END;
  RETURN jsonb_build_object('status', 'done', 'notified', notified);
END $$;

-- Readiness On-Air guard (PMO-14): while pmo.readiness.enforce_on_air,
-- approving an On-Air milestone task requires a readiness assessment for
-- the site with every check true; missing checks are named.
CREATE OR REPLACE FUNCTION public.pmo_readiness_on_air_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; code text; checks jsonb; missing text[] := '{}'; k text;
BEGIN
  IF NEW.state <> 'approved' OR OLD.state = 'approved' THEN RETURN NEW; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'pmo.readiness';
  IF NOT coalesce((cfg ->> 'enforce_on_air')::boolean, false) THEN RETURN NEW; END IF;
  SELECT sd.code INTO code FROM public.task_definitions td
  JOIN public.stage_definitions sd ON sd.id = td.stage_id
  WHERE td.id = NEW.task_def_id AND td.is_milestone_task;
  IF code IS NULL OR code NOT ILIKE '%on_air%' THEN RETURN NEW; END IF;
  SELECT a.checks INTO checks FROM public.pmo_readiness_assessments a
  WHERE a.site_id = NEW.site_id ORDER BY a.updated_at DESC LIMIT 1;
  FOREACH k IN ARRAY ARRAY['grid_power', 'optical_fiber', 'materials', 'permits'] LOOP
    IF NOT coalesce((checks ->> k)::boolean, false) THEN missing := missing || k; END IF;
  END LOOP;
  IF array_length(missing, 1) > 0 THEN
    RAISE EXCEPTION 'readiness: On-Air blocked, missing checks: %',
      array_to_string(missing, ', ') USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.task_instances') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS pmo_readiness_on_air_guard ON public.task_instances;
    CREATE TRIGGER pmo_readiness_on_air_guard
      BEFORE UPDATE OF state ON public.task_instances
      FOR EACH ROW EXECUTE FUNCTION public.pmo_readiness_on_air_guard();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_decision_notify(p_decision_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
  recips uuid[]; new_recips uuid[]; n int := 0; already int := 0;
  title text; body text; exec_state text; admin_ids uuid[]; automation_error text;
BEGIN
  -- Caller check (ARC-19): a signed-in actor, a signed job, or the
  -- AFTER INSERT delivery trigger on pmo_stage_gate_decisions
  -- (pg_trigger_depth() > 0), which must deliver every recorded
  -- decision by any door. A direct call with none of these is refused.
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL
     AND pg_trigger_depth() = 0 THEN
    RAISE EXCEPTION 'pmo gate decision notify: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.pmo_stage_gate_decisions WHERE id = p_decision_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The gate decision does not exist.')); END IF;
  recips := public.pmo_gate_decision_recipients(p_decision_id);
  title := left('Gate ' || r.gate_key || ': ' || r.decision || ' (' || r.subject_kind || ')', 200);
  body := left('Gate ' || r.gate_key || ' decided ' || r.decision || ' for ' || r.subject_kind || ' ' || r.subject_id::text
    || ', round ' || r.round::text || '. Open /pmo/gates?kind=' || r.subject_kind || '&id=' || r.subject_id::text || E'\n' || r.note, 2000);
  exec_state := CASE WHEN r.decision IN ('kill', 'hold') THEN 'recorded_not_executed' ELSE 'delivered' END;
  WITH claimed AS (
    INSERT INTO public.pmo_gate_decision_deliveries (decision_id, recipient_id, kind, dedupe_key, execution_state, note)
    SELECT p_decision_id, u, 'pmo_gate_decision', 'gate-decision:' || p_decision_id::text, exec_state,
      CASE WHEN r.decision IN ('kill', 'hold') THEN 'Kill/hold is recorded and escalated; the change to live execution state is manual with explicit confirmation.' ELSE NULL END
    FROM unnest(recips) u WHERE u IS NOT NULL
    ON CONFLICT (decision_id, recipient_id, dedupe_key) DO NOTHING
    RETURNING recipient_id)
  SELECT coalesce(array_agg(recipient_id), '{}'::uuid[]) INTO new_recips FROM claimed;
  already := coalesce(array_length(recips, 1), 0) - coalesce(array_length(new_recips, 1), 0);
  IF coalesce(array_length(new_recips, 1), 0) > 0 THEN
    PERFORM public.notify_emit(new_recips, 'pmo_gate_decision', title, body, NULL, NULL, NULL, 'pmo', 'none', NULL);
    n := coalesce(array_length(new_recips, 1), 0);
  END IF;
  IF r.decision IN ('kill', 'hold') THEN
    INSERT INTO public.pmo_gate_execution_queue (decision_id, subject_kind, subject_id, requested_action, state, requested_by)
      VALUES (p_decision_id, r.subject_kind, r.subject_id, r.decision, 'pending_manual', r.decided_by)
      ON CONFLICT (decision_id) DO NOTHING;
    -- PMO-03: when kill_requires_manual_execution is false the same apply
    -- logic runs inside this door under the deciding actor.
    DECLARE path_cfg jsonb;
    BEGIN
      SELECT value INTO path_cfg FROM public.settings WHERE key = 'pmo.path';
      IF NOT coalesce((path_cfg -> 'gates' ->> 'kill_requires_manual_execution')::boolean, true) THEN
        BEGIN
          PERFORM public.pmo_gate_execution_complete(p_decision_id,
            'Auto-executed: kill_requires_manual_execution is off');
        EXCEPTION WHEN OTHERS THEN
          automation_error := left(SQLERRM, 500);
        END;
      END IF;
    END;
    SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO admin_ids FROM public.notify_admin_ids() AS x(uid);
    WITH claimed AS (
      INSERT INTO public.pmo_gate_decision_deliveries (decision_id, recipient_id, kind, dedupe_key, execution_state, note)
      SELECT p_decision_id, u, 'pmo_gate_kill_escalation', 'gate-kill-escalation:' || p_decision_id::text, 'recorded_not_executed',
        'Kill/hold is recorded and escalated; the change to live execution state is manual with explicit confirmation.'
      FROM unnest(admin_ids) u WHERE u IS NOT NULL
      ON CONFLICT (decision_id, recipient_id, dedupe_key) DO NOTHING
      RETURNING recipient_id)
    SELECT coalesce(array_agg(recipient_id), '{}'::uuid[]) INTO new_recips FROM claimed;
    IF coalesce(array_length(new_recips, 1), 0) > 0 THEN
      PERFORM public.notify_emit(new_recips, 'pmo_gate_kill_escalation',
        left('Gate ' || r.gate_key || ': ' || r.decision || ' recorded — manual execution needed', 200),
        left('A ' || r.decision || ' decision was recorded for ' || r.subject_kind || ' ' || r.subject_id::text
          || ' (gate ' || r.gate_key || ', round ' || r.round::text || '). Open /pmo/gates to execute. Nothing was executed: the change to live execution state is manual with explicit confirmation.' || E'\n' || r.note, 2000),
        NULL, NULL, NULL, 'pmo', 'none', NULL);
    END IF;
  END IF;
  IF to_regprocedure('public.pmo_automation_emit(text,jsonb)') IS NOT NULL THEN
    BEGIN
      PERFORM public.pmo_automation_emit('gate_decided', jsonb_build_object(
        'occurrence_key', 'gate-decision:' || p_decision_id::text,
        'decision_id', p_decision_id, 'gate_key', r.gate_key, 'subject_kind', r.subject_kind,
        'subject_id', r.subject_id, 'decision', r.decision, 'round', r.round,
        'recipient_ids', to_jsonb(recips)));
    EXCEPTION WHEN OTHERS THEN
      automation_error := left(SQLERRM, 500);
    END;
  END IF;
  RETURN jsonb_build_object('decision_id', p_decision_id, 'notified', n, 'already_delivered', already,
    'execution', CASE WHEN r.decision IN ('kill', 'hold') THEN 'recorded_not_executed' ELSE 'delivered' END,
    'automation_error', automation_error);
END $$;

-- Registry declaration for pmo.readiness (completeness: every stored key
-- is declared with owner door, screen and consumers).
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.readiness', 'pmo', 'object', '{"enforce_on_air":false}'::jsonb, 'admin_save_setting',
   '/admin/settings/pmo/overview',
   'Readiness enforcement (202612310605): block On-Air until ready. Off by default.',
   'pmo gate executions (202612310605)', now(), ARRAY['global'],
   '{"required_keys":["enforce_on_air"]}'::jsonb,
   '{"control":"json","section":"pmo/overview","label_en":"PMO readiness enforcement","label_ar":"فرض جاهزية PMO","order":0}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/pmo/overview","en":"PMO overview settings","ar":"إعدادات نظرة PMO"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['plc_governance_tick_run()','pmo_control_tower_scan()',
    'pmo_delegation_expiry_tick()','pmo_evm_portfolio_spi(integer[])',
    'pmo_gate_decision_guard_12860()','pmo_gate_executions_json(text)',
    'pmo_readiness_on_air_guard()','pmo_telecom_metrics_tick()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
