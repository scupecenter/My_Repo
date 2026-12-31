-- 202612311823_dom10_control_tower_scan (DOM-10, depends DOM-03): the
-- hourly scan failed with 'query returned more than one row' as soon as
-- two exceptions existed (RETURNING ... INTO r), gate dues ignored the
-- latest decision so a passed gate never cleared, and escalation ran
-- one level per hour. Inserts are counted with a CTE, gates whose
-- latest decision is go are excluded and their due row closes on the
-- decision, escalation is one level per SLA step via last_escalated_at,
-- the owner and configured escalation_roles are notified with the link
-- argument, and titles are stored AR and EN.
-- Mirror: prisma migration byte-identical. RESET: exceptions DELETE.

ALTER TABLE public.pmo_control_tower_exceptions
  ADD COLUMN IF NOT EXISTS last_escalated_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.users (id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.pmo_gate_due_close_on_decision() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.decision = 'go' THEN
    UPDATE public.pmo_gate_due_dates
       SET status = 'closed', updated_at = now()
     WHERE gate_key = NEW.gate_key AND subject_kind = NEW.subject_kind
       AND subject_id = NEW.subject_id AND status <> 'closed';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS pmo_gate_due_close_on_decision ON public.pmo_stage_gate_decisions;
CREATE TRIGGER pmo_gate_due_close_on_decision
  AFTER INSERT ON public.pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION public.pmo_gate_due_close_on_decision();

CREATE OR REPLACE FUNCTION public.pmo_control_tower_scan() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; opened int := 0; resolved int := 0; escalated int := 0; r record;
  ack_hours int; esc_hours int; max_level int; recips uuid[];
  partial boolean := false; errors jsonb := '[]'::jsonb;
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

  CREATE TEMP TABLE IF NOT EXISTS pmo_ct_desired (
    subject_key text PRIMARY KEY, title_en text, title_ar text, severity text, project_id uuid
  ) ON COMMIT DROP;
  DELETE FROM pmo_ct_desired;

  IF to_regclass('public.pmo_gate_due_dates') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'gate_overdue:' || g.gate_key || ':' || g.subject_id::text,
      'Gate overdue: ' || g.gate_key, 'بوابة متأخرة: ' || g.gate_key, 'high',
      CASE WHEN g.subject_kind = 'project' THEN g.subject_id END
    FROM public.pmo_gate_due_dates g
    WHERE g.due_date < now()::date AND g.status <> 'closed'
      AND coalesce((SELECT d.decision FROM public.pmo_stage_gate_decisions d
                     WHERE d.gate_key = g.gate_key AND d.subject_kind = g.subject_kind
                       AND d.subject_id = g.subject_id
                     ORDER BY d.round DESC LIMIT 1), '') <> 'go'
    ON CONFLICT DO NOTHING;
  END IF;
  IF to_regclass('public.pmo_contracts') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'contract_expiry:' || c.id::text,
      'Contract expiring: ' || coalesce(c.contract_ref, c.id::text), 'عقد يقترب من الانتهاء: ' || coalesce(c.contract_ref, c.id::text), 'medium', NULL
    FROM public.pmo_contracts c
    WHERE c.end_date IS NOT NULL AND c.end_date <= now()::date + 30
      AND coalesce(c.state, 'active') NOT IN ('terminated', 'closed')
    ON CONFLICT DO NOTHING;
  END IF;
  BEGIN
    INSERT INTO pmo_ct_desired
    SELECT 'deviation:' || d.id::text, 'Budget/tolerance deviation', 'انحراف عن الميزانية أو حد التحمل', 'high', NULL
    FROM public.plc_deviations d WHERE d.status IN ('escalated', 'stopped')
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    partial := true;
    errors := errors || jsonb_build_object('branch', 'deviation', 'error', left(SQLERRM, 500));
    PERFORM public.pmo_automation_error_log('control_tower:deviation', SQLERRM);
  END;
  BEGIN
    INSERT INTO pmo_ct_desired
    SELECT 'critical_risk:' || rr.risk_entity_id::text,
      'Critical risk with overdue response', 'مخاطرة حرجة باستجابة متأخرة', 'critical', NULL
    FROM public.register_records rec
    JOIN public.pmo_risk_responses rr ON rr.risk_entity_id = rec.entity_id
    WHERE rec.register_key = 'risks' AND rec.is_current AND rec.state <> 'voided'
      AND coalesce(rec.data ->> 'band', rec.data ->> 'severity', rec.data ->> 'risk_level', '')
          IN ('critical', 'high')
      AND rr.due_date < now()::date
      AND rr.status IN ('planned', 'in_progress')
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    partial := true;
    errors := errors || jsonb_build_object('branch', 'critical_risk', 'error', left(SQLERRM, 500));
    PERFORM public.pmo_automation_error_log('control_tower:critical_risk', SQLERRM);
  END;
  IF to_regclass('public.task_instances') IS NOT NULL THEN
    INSERT INTO pmo_ct_desired
    SELECT 'late_milestone:' || t.site_id::text || ':' || sd.code,
      'Late milestone: ' || sd.code, 'مرحلة متأخرة: ' || sd.code, 'medium', s.project_id
    FROM public.task_instances t
    JOIN public.task_definitions td ON td.id = t.task_def_id AND td.is_milestone_task
    JOIN public.stage_definitions sd ON sd.id = td.stage_id
    JOIN public.sites s ON s.id = t.site_id
    WHERE t.planned_date IS NOT NULL AND t.planned_date < now()::date
      AND t.state NOT IN ('approved', 'na', 'skipped')
    ON CONFLICT DO NOTHING;
  END IF;
  BEGIN
    INSERT INTO pmo_ct_desired
    SELECT 'finance_overrun:' || ca.id::text, 'Finance overrun against budget', 'تجاوز مالي للميزانية', 'high', NULL
    FROM public.pmo_evm_control_accounts ca
    JOIN public.pmo_evm_periods ep ON ep.control_account_id = ca.id AND ep.removed_at IS NULL
    WHERE ca.removed_at IS NULL AND ca.budget_at_completion > 0
    GROUP BY ca.id, ca.budget_at_completion
    HAVING sum(ep.actual_cost) > ca.budget_at_completion
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    partial := true;
    errors := errors || jsonb_build_object('branch', 'finance_overrun', 'error', left(SQLERRM, 500));
    PERFORM public.pmo_automation_error_log('control_tower:finance_overrun', SQLERRM);
  END;

  -- DOM-10: count inserts with a CTE; RETURNING ... INTO r failed with
  -- 'query returned more than one row' as soon as two causes existed.
  WITH upserted AS (
    INSERT INTO public.pmo_control_tower_exceptions
      (subject_key, title_en, title_ar, severity, project_id, sla_due_at)
    SELECT d.subject_key, d.title_en, d.title_ar, d.severity, d.project_id,
      now() + make_interval(hours => ack_hours)
    FROM pmo_ct_desired d
    ON CONFLICT (subject_key) DO UPDATE
      SET status = CASE WHEN public.pmo_control_tower_exceptions.status = 'resolved'
                        THEN 'open' ELSE public.pmo_control_tower_exceptions.status END,
          resolved_at = CASE WHEN public.pmo_control_tower_exceptions.status = 'resolved'
                             THEN NULL ELSE public.pmo_control_tower_exceptions.resolved_at END,
          title_en = EXCLUDED.title_en, title_ar = EXCLUDED.title_ar, updated_at = now()
    RETURNING (xmax = 0) AS inserted
  )
  SELECT count(*) FILTER (WHERE inserted) INTO opened FROM upserted;

  UPDATE public.pmo_control_tower_exceptions e
  SET status = 'resolved', resolved_at = now(), updated_at = now()
  WHERE e.status <> 'resolved'
    AND e.subject_key LIKE ANY (ARRAY['gate_overdue:%', 'contract_expiry:%', 'deviation:%',
      'critical_risk:%', 'late_milestone:%', 'finance_overrun:%'])
    AND NOT EXISTS (SELECT 1 FROM pmo_ct_desired d WHERE d.subject_key = e.subject_key);
  GET DIAGNOSTICS resolved = ROW_COUNT;

  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  FOR r IN
    UPDATE public.pmo_control_tower_exceptions e
    SET status = 'escalated', escalation_level = e.escalation_level + 1,
        last_escalated_at = now(), updated_at = now()
    WHERE e.status IN ('open', 'acknowledged', 'escalated')
      AND e.escalation_level < max_level
      -- DOM-10: one level per SLA step, not per hourly run.
      AND (e.last_escalated_at IS NULL
           OR e.last_escalated_at < now() - make_interval(hours => esc_hours))
      AND ((e.status = 'open' AND e.created_at < now() - make_interval(hours => ack_hours))
        OR e.created_at < now() - make_interval(hours => esc_hours))
    RETURNING e.*
  LOOP
    escalated := escalated + 1;
    -- Notify the owner and the configured escalation roles beside admins.
    SELECT coalesce(array_agg(DISTINCT uid), '{}'::uuid[]) INTO recips FROM (
      SELECT unnest(recips) AS uid
      UNION SELECT r.owner_id WHERE r.owner_id IS NOT NULL
      UNION SELECT ur.user_id FROM public.user_roles ur
              JOIN public.roles ro ON ro.id = ur.role_id
             WHERE ro.name IN (SELECT jsonb_array_elements_text(
                     coalesce(cfg -> 'control_tower' -> 'escalation_roles', '[]'::jsonb)))
    ) s WHERE uid IS NOT NULL;
    IF coalesce(array_length(recips, 1), 0) > 0 THEN
      PERFORM public.notify_emit(recips, 'pmo_control_tower_escalation',
        left('Control tower escalation L' || r.escalation_level || ': ' || r.title_en, 200),
        left(r.title_en || ' (' || r.subject_key || ') escalated to level '
          || r.escalation_level || '. Open /pmo/risks to act.', 2000),
        '/pmo/risks?exception=' || r.id::text, NULL, NULL, 'pmo', 'title', NULL);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('status', CASE WHEN partial THEN 'partial' ELSE 'done' END,
    'opened', opened, 'resolved', resolved, 'escalated', escalated, 'errors', errors);
END $$;

-- DOM-10 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['pmo_control_tower_scan','pmo_gate_due_close_on_decision'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['pmo_control_tower_scan'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
