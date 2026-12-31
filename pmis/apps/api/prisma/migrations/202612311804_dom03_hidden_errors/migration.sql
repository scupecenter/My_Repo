-- DOM-03: the 2026123106xx/07xx SQL hid its errors, so automations
-- reported success and did nothing. This migration corrects each broken
-- statement and makes every remaining handler log to the audit log and
-- report a partial status instead of swallowing the error.

-- Shared logger: one audit row per swallowed automation failure.
CREATE OR REPLACE FUNCTION public.pmo_automation_error_log(p_where text, p_error text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.log_audit_write('pmo_automation_partial', 'pmo_automation', p_where,
    NULL, jsonb_build_object('where', p_where, 'error', left(p_error, 1000)),
    'DOM-03: automation branch failed and was logged, not hidden');
END $$;

-- 1) Control tower scan: critical risks from the risks register joined to
--    overdue responses, finance overrun from EVM actual cost vs budget,
--    deviations in escalated/stopped. Each branch logs and marks partial.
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
  BEGIN
    INSERT INTO pmo_ct_desired
    SELECT 'deviation:' || d.id::text, 'Budget/tolerance deviation', 'high', NULL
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
      'Critical risk with overdue response', 'critical', NULL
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
      'Late milestone: ' || sd.code, 'medium', s.project_id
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
    SELECT 'finance_overrun:' || ca.id::text, 'Finance overrun against budget', 'high', NULL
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
        '/pmo/risks', NULL, NULL, 'pmo', 'title', NULL);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('status', CASE WHEN partial THEN 'partial' ELSE 'done' END,
    'opened', opened, 'resolved', resolved, 'escalated', escalated, 'errors', errors);
END $$;

-- 2) Delegation expiry: revoked_at IS NULL, no status column; failures log
--    and return partial instead of skipped.
CREATE OR REPLACE FUNCTION public.pmo_delegation_expiry_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE notified int := 0; r record; recips uuid[];
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF to_regclass('public.plc_delegations') IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'delegations_not_merged', 'notified', 0);
  END IF;
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  BEGIN
    FOR r IN
      SELECT id, delegator_id, delegate_id, valid_to FROM public.plc_delegations
      WHERE valid_to::date BETWEEN now()::date AND now()::date + 3
        AND revoked_at IS NULL
    LOOP
      IF coalesce(array_length(recips, 1), 0) > 0 THEN
        PERFORM public.notify_emit(recips, 'pmo_delegation_expiry',
          'Delegation expiring soon',
          left('A delegation expires on ' || r.valid_to::text
            || '. Open /steering-committee to renew or revoke.', 2000),
          '/steering-committee', NULL, NULL, 'pmo', 'title', NULL);
        notified := notified + 1;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.pmo_automation_error_log('delegation_expiry', SQLERRM);
    RETURN jsonb_build_object('status', 'partial', 'error', left(SQLERRM, 500), 'notified', notified);
  END;
  RETURN jsonb_build_object('status', 'done', 'notified', notified);
END $$;

-- 3) Milestone ledger: source/entry_ref/entry_date, source 'manual'.
CREATE OR REPLACE FUNCTION public.pmo_milestone_post_ledger(p_node uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.pmo_wbs_nodes%ROWTYPE; ref text; ledger_error text;
BEGIN
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node;
  IF NOT FOUND OR n.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('posted', false, 'reason', 'not_paid'); END IF;
  ref := 'PM-' || substr(p_node::text, 1, 8);
  INSERT INTO public.pmo_milestone_ledger_links (node_id, ledger_ref, amount, currency)
    VALUES (p_node, ref, n.payment_amount, n.payment_currency)
    ON CONFLICT (node_id) DO NOTHING;
  BEGIN
    INSERT INTO public.pmo_ledger_entries
      (source, entry_ref, entry_date, amount, currency, description, created_by)
    VALUES ('manual', ref, now()::date, n.payment_amount, n.payment_currency,
            'Payment milestone ' || ref, public.app_actor())
    ON CONFLICT (source, entry_ref) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    ledger_error := left(SQLERRM, 500);
    PERFORM public.pmo_automation_error_log('milestone_ledger:' || ref, SQLERRM);
  END;
  RETURN jsonb_build_object('posted', true, 'ledger_ref', ref,
    'amount', n.payment_amount, 'currency', n.payment_currency,
    'status', CASE WHEN ledger_error IS NULL THEN 'done' ELSE 'partial' END,
    'error', ledger_error);
END $$;

-- 4) Example schedules and packs in separate blocks; packs carry an owner
--    (first System Admin) so the seed cannot roll the schedules back.
DO $$
DECLARE cur jsonb;
BEGIN
  SELECT value INTO cur FROM public.settings WHERE key = 'pmo.report_schedules';
  IF cur IS NULL OR coalesce(jsonb_array_length(cur -> 'items'), 0) = 0 THEN
    INSERT INTO public.settings (key, value, description, updated_at) VALUES
      ('pmo.report_schedules', '{"items":[
        {"id":"seed-weekly-pmo","name":"Weekly PMO status","cadence":"weekly","enabled":false,"spec":{"recipients":[]}},
        {"id":"seed-monthly-portfolio","name":"Monthly portfolio","cadence":"monthly","enabled":false,"spec":{"recipients":[]}},
        {"id":"seed-quarterly-steering","name":"Quarterly steering pack","cadence":"monthly","enabled":false,"spec":{"recipients":[]}}]}'::jsonb,
       'PMO-16 example schedules (disabled).', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
      WHERE coalesce(jsonb_array_length(public.settings.value -> 'items'),0) = 0;
  END IF;
END $$;
DO $$
DECLARE owner uuid;
BEGIN
  SELECT uid INTO owner FROM public.notify_admin_ids() AS x(uid) LIMIT 1;
  IF owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.report_packs) THEN
    INSERT INTO public.report_packs (owner_id, name, name_ar) VALUES
      (owner, 'Weekly PMO status', 'حالة مكتب المشاريع الأسبوعية'),
      (owner, 'Monthly portfolio', 'المحفظة الشهرية'),
      (owner, 'Quarterly steering pack', 'حزمة اللجنة التوجيهية ربع السنوية');
  END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM public.pmo_automation_error_log('example_report_packs', SQLERRM);
END $$;

-- 5) Nightly settings-health job with the registry's real columns.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active)
VALUES ('settings_health_nightly', 'Settings health', 'صحة الإعدادات', 'daily', true)
ON CONFLICT (code) DO UPDATE SET is_active = true;

DO $$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.pmo_automation_error_log(text, text)',
    'public.pmo_control_tower_scan()',
    'public.pmo_delegation_expiry_tick()',
    'public.pmo_milestone_post_ledger(uuid)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', fn);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', fn);
    END IF;
  END LOOP;
END $$;

-- DOM-03 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['pmo_automation_error_log','pmo_control_tower_scan','pmo_delegation_expiry_tick','pmo_milestone_post_ledger'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['pmo_control_tower_scan','pmo_delegation_expiry_tick'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
