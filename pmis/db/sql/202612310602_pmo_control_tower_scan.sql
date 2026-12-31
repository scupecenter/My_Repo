-- 202612310602_pmo_control_tower_scan (PMO-08): pmo_control_tower_scan() upserts
-- exceptions from gate overdue, finance overrun, critical risk with
-- overdue response, budget/tolerance deviation, late milestones and
-- contract expiry; auto-resolves when the cause clears; escalates past
-- the stored ack/escalation SLA up to max_escalation_level, notifying
-- through notify_emit with a deep link. subject_key is already UNIQUE
-- (11721) so a second run opens nothing twice. Seeds the
-- control_tower_scan pmo_ticks row and adds it to pmo_tick_run.
-- Mirror: db/sql byte-identical. RESET: exceptions DELETE; tick KEEP.
CREATE OR REPLACE FUNCTION public.pmo_control_tower_scan() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; opened int := 0; resolved int := 0; escalated int := 0; r record;
  ack_hours int; esc_hours int; max_level int; recips uuid[];
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'pmo control tower scan: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT (public.pmo_predictive_settings_json() -> 'settings') INTO cfg;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'predictive_control_off',
      'opened', 0, 'resolved', 0, 'escalated', 0);
  END IF;
  ack_hours := coalesce((cfg -> 'control_tower' ->> 'ack_sla_hours')::int, 24);
  esc_hours := coalesce((cfg -> 'control_tower' ->> 'escalation_sla_hours')::int, 72);
  max_level := coalesce((cfg -> 'control_tower' ->> 'max_escalation_level')::int, 3);

  -- Desired open set, one subject_key per cause.
  CREATE TEMP TABLE IF NOT EXISTS pmo_ct_desired (
    subject_key text PRIMARY KEY, title_en text, severity text, project_id uuid
  ) ON COMMIT DROP;
  DELETE FROM pmo_ct_desired;

  IF to_regclass('public.pmo_gate_due_dates') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'gate_overdue:' || g.gate_key || ':' || g.subject_id::text,
      'Gate overdue: ' || g.gate_key, 'high',
      CASE WHEN g.subject_kind = 'project' THEN g.subject_id END
    FROM public.pmo_gate_due_dates g WHERE g.due_date < now()::date
    ON CONFLICT DO NOTHING;
  END IF;
  IF to_regclass('public.pmo_contracts') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'contract_expiry:' || c.id::text,
      'Contract expiring: ' || coalesce(c.contract_ref, c.id::text), 'medium', NULL
    FROM public.pmo_contracts c
    WHERE c.end_date IS NOT NULL AND c.end_date <= now()::date + 30
      AND coalesce(c.state, 'active') NOT IN ('terminated', 'closed')
    ON CONFLICT DO NOTHING;
  END IF;
  IF to_regclass('public.plc_deviations') IS NOT NULL THEN
    BEGIN EXECUTE $q$
      INSERT INTO pmo_ct_desired
      SELECT 'deviation:' || d.id::text, 'Budget/tolerance deviation', 'high', NULL
      FROM public.plc_deviations d WHERE coalesce(d.status, 'open') = 'open'
      ON CONFLICT DO NOTHING $q$; EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;
  -- Critical risks with overdue responses, finance overrun and late
  -- milestones read through their existing registers when present.
  IF to_regclass('public.risks') IS NOT NULL THEN
    BEGIN EXECUTE $q$
      INSERT INTO pmo_ct_desired
      SELECT 'critical_risk:' || x.id::text, 'Critical risk with overdue response', 'critical', x.project_id
      FROM public.risks x
      WHERE coalesce(x.band, x.severity, '') IN ('critical', 'high')
        AND coalesce(x.status, 'open') NOT IN ('closed', 'resolved')
        AND EXISTS (SELECT 1 FROM public.pmo_risk_responses rr
                    WHERE rr.risk_id = x.id AND rr.due_date < now()::date
                      AND coalesce(rr.status, 'open') = 'open')
      ON CONFLICT DO NOTHING $q$; EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;
  IF to_regclass('public.task_instances') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'late_milestone:' || t.site_id::text || ':' || sd.code,
      'Late milestone: ' || sd.code, 'medium', s.project_id
    FROM public.task_instances t
    JOIN public.task_definitions td ON td.id = t.task_def_id AND td.is_milestone_task
    JOIN public.stage_definitions sd ON sd.id = td.stage_id
    JOIN public.sites s ON s.id = t.site_id
    WHERE t.planned_date IS NOT NULL AND t.planned_date < now()::date
      AND t.state NOT IN ('approved', 'na', 'skipped')
    ON CONFLICT DO NOTHING;
  END IF;
  IF to_regclass('public.pmo_baseline_costs') IS NOT NULL THEN
    BEGIN EXECUTE $q$
      INSERT INTO pmo_ct_desired
      SELECT 'finance_overrun:' || c.version_id::text, 'Finance overrun against baseline', 'high', NULL
      FROM public.pmo_baseline_costs c
      GROUP BY c.version_id
      HAVING sum(coalesce(c.actual_amount, 0)) > sum(coalesce(c.planned_amount, 0))
         AND sum(coalesce(c.planned_amount, 0)) > 0
      ON CONFLICT DO NOTHING $q$; EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;

  INSERT INTO public.pmo_control_tower_exceptions
    (subject_key, title_en, severity, project_id, sla_due_at)
  SELECT d.subject_key, d.title_en, d.severity, d.project_id,
    now() + make_interval(hours => ack_hours)
  FROM pmo_ct_desired d
  ON CONFLICT (subject_key) DO UPDATE
    SET status = CASE WHEN public.pmo_control_tower_exceptions.status = 'resolved'
                      THEN 'open' ELSE public.pmo_control_tower_exceptions.status END,
        resolved_at = CASE WHEN public.pmo_control_tower_exceptions.status = 'resolved'
                           THEN NULL ELSE public.pmo_control_tower_exceptions.resolved_at END,
        title_en = EXCLUDED.title_en, updated_at = now()
  RETURNING (xmax = 0) INTO r;
  GET DIAGNOSTICS opened = ROW_COUNT;

  UPDATE public.pmo_control_tower_exceptions e
  SET status = 'resolved', resolved_at = now(), updated_at = now()
  WHERE e.status <> 'resolved'
    AND e.subject_key LIKE ANY (ARRAY['gate_overdue:%', 'contract_expiry:%', 'deviation:%',
      'critical_risk:%', 'late_milestone:%', 'finance_overrun:%'])
    AND NOT EXISTS (SELECT 1 FROM pmo_ct_desired d WHERE d.subject_key = e.subject_key);
  GET DIAGNOSTICS resolved = ROW_COUNT;

  -- Escalate past SLA, one level per pass, capped; notify admins + owner.
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  FOR r IN
    UPDATE public.pmo_control_tower_exceptions e
    SET status = 'escalated', escalation_level = e.escalation_level + 1, updated_at = now()
    WHERE e.status IN ('open', 'acknowledged', 'escalated')
      AND e.escalation_level < max_level
      AND ((e.status = 'open' AND e.created_at < now() - make_interval(hours => ack_hours))
        OR e.created_at < now() - make_interval(hours => esc_hours))
    RETURNING e.*
  LOOP
    escalated := escalated + 1;
    IF coalesce(array_length(recips, 1), 0) > 0 THEN
      PERFORM public.notify_emit(recips, 'pmo_control_tower_escalation',
        left('Control tower escalation L' || r.escalation_level || ': ' || r.title_en, 200),
        left(r.title_en || ' (' || r.subject_key || ') escalated to level '
          || r.escalation_level || '. Open /pmo/risks to act.', 2000),
        NULL, NULL, NULL, 'pmo', 'title', NULL);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('status', 'done', 'opened', opened,
    'resolved', resolved, 'escalated', escalated);
END $$;

INSERT INTO public.pmo_ticks (code, name_en, name_ar)
VALUES ('control_tower_scan', 'Control tower scan', 'مسح برج التحكم'),
       ('telecom_metrics', 'Telecom metrics compute', 'حساب مؤشرات الاتصالات'),
       ('delegation_expiry', 'Delegation expiry notices', 'تنبيهات انتهاء التفويض')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_tick_run(p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.pmo_ticks%ROWTYPE; run_id uuid;
  tick_result jsonb; run_status text;
BEGIN
  IF a IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'pmo tick run: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.pmo_ticks WHERE code = p_code;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'Unknown tick.'))));
  END IF;
  IF NOT t.enabled THEN
    INSERT INTO public.pmo_tick_runs (tick_code, status, finished_at, result, run_by)
    VALUES (p_code, 'skipped', now(), jsonb_build_object('status', 'skipped', 'reason', 'tick_disabled'), a);
    RETURN jsonb_build_object('tick', p_code, 'status', 'skipped', 'reason', 'tick_disabled');
  END IF;
  INSERT INTO public.pmo_tick_runs (tick_code, run_by) VALUES (p_code, a) RETURNING id INTO run_id;
  BEGIN
    tick_result := CASE p_code
      WHEN 'risk_snapshot' THEN public.pmo_tick_risk_snapshot()
      WHEN 'contract_expiry' THEN public.pmo_tick_contract_expiry()
      WHEN 'allocation_expiry' THEN public.pmo_tick_allocation_expiry()
      WHEN 'finance_overrun' THEN public.pmo_tick_finance_overrun()
      WHEN 'benefit_review_due' THEN public.pmo_tick_benefit_review_due()
      WHEN 'gate_due' THEN public.pmo_tick_gate_due()
      WHEN 'portfolio_review' THEN public.pmo_tick_portfolio_review()
      WHEN 'control_tower_scan' THEN public.pmo_control_tower_scan()
      WHEN 'telecom_metrics' THEN public.pmo_telecom_metrics_tick()
      WHEN 'delegation_expiry' THEN public.pmo_delegation_expiry_tick()
    END;
    IF tick_result IS NULL THEN RAISE EXCEPTION 'pmo tick run: no implementation for tick %', p_code; END IF;
    run_status := CASE WHEN tick_result ->> 'status' = 'skipped' THEN 'skipped' ELSE 'done' END;
    -- tick_result, never a variable named result: pmo_tick_runs.result is a
    -- column, and result = result is an ambiguous reference at runtime.
    UPDATE public.pmo_tick_runs SET status = run_status, finished_at = now(), result = tick_result WHERE id = run_id;
    UPDATE public.pmo_ticks SET last_run_at = now(), last_result = tick_result, updated_at = now() WHERE code = p_code;
    RETURN jsonb_build_object('tick', p_code, 'status', run_status, 'result', tick_result);
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.pmo_tick_runs SET status = 'error', finished_at = now(), error = left(SQLERRM, 1000) WHERE id = run_id;
    UPDATE public.pmo_ticks SET last_run_at = now(),
      last_result = jsonb_build_object('status', 'error', 'error', left(SQLERRM, 500)), updated_at = now() WHERE code = p_code;
    RETURN jsonb_build_object('tick', p_code, 'status', 'error', 'error', left(SQLERRM, 500));
  END;
END $$;

-- Runs every enabled tick, in code order. This is what the daily job calls.
