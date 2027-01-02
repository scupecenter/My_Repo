-- 202701021342_om_auto_loops: AUTO-08 (O&M background loops actually run) +
-- AUTO-09 (alarm -> ticket loop) on carrier #4463.
-- AUTO-08: job_registry rows om_sla (5 minutes), om_pm_generate (daily),
-- om_permits_expiry (daily), om_telemetry (hourly), seeded active; the
-- feature settings (om.operations / om.telemetry / om.leases_permits)
-- stay OFF by default and gate the work itself. jobs.service drives the
-- 5-minute SLA timer, the hourly telemetry step and the daily PM/permits
-- steps. om_ops_pm_generate_due() generates every due PM occurrence
-- (catch-up inside the lead window) as one corrective_work_orders entry
-- record + om_tickets envelope + om_pm_dues row per occurrence.
-- om_ops_sla_sweep() no longer refuses a region-scoped session: it sweeps
-- only the caller's regions, stamps AT_RISK once per ticket and BREACHED
-- once per ticket, one deduped Outbox event each, then runs the AUTO-16
-- escalation tick when that carrier has landed.
-- AUTO-09: om_ticket_from_alarm(uuid) is called by om_oss_alarm_ingest in
-- the same transaction: configured severities on a mapped site/asset,
-- not planned, no approved maintenance window -> one Corrective work
-- order + ticket; an alarm storm reuses the open parent ticket of the
-- same site inside storm_window_minutes; restore resolves the ticket
-- pending confirmation, a re-raise reopens it. Outbox occurrence keys
-- carry the event id and the active occurrence start, so a re-raise is a
-- new event and a repeat is not.
-- Byte order runs 12840 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (999760 carries the same final doors appended).
-- Mirror: db/sql/202701021342_om_auto_loops.sql (byte-identical).
DO $b12840$ BEGIN
  IF to_regclass('public.om_tickets') IS NULL OR to_regclass('public.om_noc_events') IS NULL OR to_regclass('public.om_pm_plans') IS NULL OR to_regclass('public.settings') IS NULL OR to_regclass('public.job_registry') IS NULL THEN RETURN; END IF;
  EXECUTE $b12840body$
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------- AUTO-08 jobs
-- The 5-minute SLA loop needs its cadence word: widen the 1097 check once.
DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'job_registry_cadence_check'
                    AND conrelid = 'public.job_registry'::regclass
                    AND pg_get_constraintdef(oid) NOT LIKE '%5 minutes%') THEN
    ALTER TABLE public.job_registry DROP CONSTRAINT job_registry_cadence_check;
    ALTER TABLE public.job_registry ADD CONSTRAINT job_registry_cadence_check
      CHECK (cadence IN ('5 minutes', 'hourly', 'daily', 'weekly'));
  END IF;
END $$;
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('om_sla', 'O&M SLA sweep (at-risk and breached)', 'مسح اتفاقية خدمة التشغيل والصيانة', '5 minutes', true),
  ('om_pm_generate', 'O&M preventive maintenance generation', 'توليد الصيانة الوقائية', 'daily', true),
  ('om_permits_expiry', 'O&M lease and permit expiry alerts', 'تنبيهات انتهاء الإيجارات والتصاريح', 'daily', true),
  ('om_telemetry', 'O&M telemetry degradation sweep', 'مسح تدهور القياس عن بعد', 'hourly', true)
ON CONFLICT (code) DO NOTHING;

-- OSS settings: severity -> priority defaults merge over any stored value,
-- so an old stored object without the key still maps every severity.
CREATE OR REPLACE FUNCTION public.om_oss_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d jsonb := '{"enabled":false,"protocol":"rest_webhook","storm_window_minutes":15,"rate_limit_per_minute":600,"snmp_syslog_adapter":false,"auto_ticket_severities":["critical"],"severity_priority":{"critical":"P1","high":"P2","medium":"P3","low":"P4"}}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.oss_ingestion';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v || jsonb_build_object('severity_priority',
    coalesce(d -> 'severity_priority', '{}'::jsonb)
    || CASE WHEN jsonb_typeof(v -> 'severity_priority') = 'object'
            THEN v -> 'severity_priority' ELSE '{}'::jsonb END);
END $$;
UPDATE public.settings_registry
   SET default_value = coalesce(default_value, '{}'::jsonb) || jsonb_build_object(
         'severity_priority',
         '{"critical":"P1","high":"P2","medium":"P3","low":"P4"}'::jsonb),
       updated_at = now()
 WHERE key = 'om.oss_ingestion'
   AND to_regclass('public.settings_registry') IS NOT NULL;

-- One corrective_work_orders entry record, deduped by custom marker.
-- Internal only: never granted to the app role; the PM generator and the
-- alarm door below are its callers.
CREATE OR REPLACE FUNCTION public.om_ops_cwo_ensure(p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.register_definitions%ROWTYPE; eid uuid; rid uuid; who uuid;
BEGIN
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'corrective_work_orders' AND is_active AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT r.entity_id INTO eid FROM public.register_records r
   WHERE r.register_key = 'corrective_work_orders' AND r.state <> 'voided'
     AND r.custom -> 'om_auto' ->> 'dedupe' = p ->> 'dedupe'
   ORDER BY r.version_no DESC LIMIT 1;
  IF eid IS NOT NULL THEN RETURN eid; END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     levels_required, data, custom, created_by, level_opened_at, source)
  VALUES (eid, 'corrective_work_orders', nullif(p ->> 'site_id', '')::uuid,
     nullif(p ->> 'region_id', '')::int, nullif(p ->> 'site_id', '') IS NULL,
     true, 'entry', d.approval_levels, coalesce(p -> 'data', '{}'::jsonb),
     jsonb_build_object('om_auto', jsonb_build_object(
       'dedupe', p ->> 'dedupe', 'source', p ->> 'source', 'generated_at', now())),
     who, now(), 'automation')
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
      USING rid, who;
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_audit(''register_record_create'', $1, NULL, public.reg_snap($1), NULL)'
      USING rid;
  END IF;
  RETURN eid;
END $$;

-- AUTO-08: generate every due PM occurrence. Catch-up: while the next due
-- is inside the lead window, generate it and advance by interval_days, so
-- a plan three intervals behind yields three occurrences in one pass.
-- One advisory lock per plan; the (plan_id, due_at) unique row, the work
-- order dedupe marker and the ticket source_ref make a repeat a no-op.
CREATE OR REPLACE FUNCTION public.om_ops_pm_generate_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_ops_settings();
  lead int := greatest(coalesce((s ->> 'pm_lead_days')::int, 7), 0);
  v text := nullif(current_setting('app.region_ids', true), '');
  plan public.om_pm_plans%ROWTYPE;
  due_at timestamptz; wo uuid; t jsonb; n int := 0; plans int := 0; guard int;
BEGIN
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('generated', 0, 'plans', 0,
      'skipped', 'om_operations_off', 'can_execute', false);
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR plan IN SELECT * FROM public.om_pm_plans
               WHERE active AND next_due_at <= now() + make_interval(days => lead)
                 AND (v IS NULL OR v = '*'
                      OR region_id::text = ANY (string_to_array(v, ',')))
               ORDER BY next_due_at LOOP
    PERFORM pg_advisory_xact_lock(hashtext('om-pm-generate:' || plan.id::text));
    SELECT * INTO plan FROM public.om_pm_plans WHERE id = plan.id FOR UPDATE;
    IF NOT plan.active THEN CONTINUE; END IF;
    plans := plans + 1; guard := 0;
    WHILE plan.next_due_at <= now() + make_interval(days => lead) AND guard < 366 LOOP
      guard := guard + 1; due_at := plan.next_due_at;
      wo := public.om_ops_cwo_ensure(jsonb_build_object(
        'dedupe', 'om-pm:' || plan.id::text || ':' || to_char(due_at, 'YYYYMMDD'),
        'source', 'om_pm_generate', 'site_id', plan.site_id, 'region_id', plan.region_id,
        'data', jsonb_build_object(
          'wo_no', plan.code || '-' || to_char(due_at, 'YYYYMMDD'),
          'title', plan.job_title, 'description', plan.name_en,
          'work_type', 'Preventive', 'source', 'Planned',
          'priority', CASE plan.priority WHEN 'P1' THEN 'Critical' WHEN 'P2' THEN 'High'
                                          WHEN 'P4' THEN 'Low' ELSE 'Medium' END,
          'status', 'Reported', 'reported_date', to_char(now(), 'YYYY-MM-DD'),
          'planned_start', to_char(due_at, 'YYYY-MM-DD'),
          'pm_plan_id', plan.id::text, 'pm_due_at', due_at)));
      IF wo IS NULL THEN EXIT; END IF;
      t := public.om_ops_ticket_create(jsonb_build_object(
        'source_ref', plan.code || '-' || to_char(due_at, 'YYYYMMDD'),
        'region_id', plan.region_id, 'project_id', plan.project_id,
        'site_id', plan.site_id, 'priority', plan.priority, 'work_type', 'PM',
        'work_order_record_id', wo,
        'required_skills', to_jsonb(plan.required_skills),
        'safety_checks', to_jsonb(plan.safety_checks),
        'runbook_ref', plan.runbook_ref));
      INSERT INTO public.om_pm_dues (plan_id, region_id, due_at, ticket_id, work_order_record_id)
      VALUES (plan.id, plan.region_id, due_at, (t ->> 'id')::uuid, wo)
      ON CONFLICT (plan_id, due_at) DO UPDATE
         SET ticket_id = EXCLUDED.ticket_id, work_order_record_id = EXCLUDED.work_order_record_id;
      UPDATE public.om_pm_plans
         SET last_generated_at = now(),
             next_due_at = due_at + make_interval(days => plan.interval_days),
             updated_at = now()
       WHERE id = plan.id RETURNING * INTO plan;
      n := n + 1;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('generated', n, 'plans', plans, 'can_execute', false);
END $$;

-- AUTO-08: SLA sweep. A region-scoped session sweeps only its regions
-- (the old guard(NULL) refused it outright); a job sweeps all. AT_RISK is
-- stamped and emitted once per ticket, BREACHED once per ticket.
CREATE OR REPLACE FUNCTION public.om_ops_sla_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_ops_settings();
  v text := nullif(current_setting('app.region_ids', true), '');
  t public.om_tickets%ROWTYPE; verdict jsonb; subj jsonb; dedupe text;
  breached int := 0; at_risk int := 0; esc jsonb;
BEGIN
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('breached', 0, 'at_risk', 0,
      'skipped', 'om_operations_off', 'can_execute', false);
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.app_actor() IS NOT NULL
     AND NOT public.app_has_permission(public.app_actor(),
           'corrective_work_orders', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'om operations: corrective_work_orders edit required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR t IN SELECT * FROM public.om_tickets
            WHERE status IN ('open', 'in_progress')
              AND (v IS NULL OR v = '*'
                   OR region_id::text = ANY (string_to_array(v, ',')))
            ORDER BY opened_at
            FOR UPDATE SKIP LOCKED LOOP
    verdict := public.om_ops_sla_json(t);
    IF coalesce((verdict ->> 'breached')::boolean, false) THEN
      IF t.breached_at IS NULL THEN
        UPDATE public.om_tickets
           SET sla_state = 'BREACHED', breached_at = now(), updated_at = now()
         WHERE id = t.id;
        dedupe := 'om-operations:sla-breached:' || t.id::text;
        subj := jsonb_build_object('ticket_id', t.id, 'source_ref', t.source_ref,
          'priority', t.priority, 'work_type', t.work_type, 'region_id', t.region_id,
          'project_id', t.project_id, 'site_id', t.site_id,
          'work_order_record_id', t.work_order_record_id,
          'occurrence_key', dedupe, 'can_execute', false);
        INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
        VALUES (dedupe, 'om_operations', 'sla_breached', subj,
                public.automation_event_subject_key(subj, dedupe))
        ON CONFLICT (dedupe_key) DO NOTHING;
        breached := breached + 1;
      END IF;
    ELSIF t.sla_state = 'WITHIN'
          AND (verdict ->> 'response_state' = 'AT_RISK'
               OR verdict ->> 'resolution_state' = 'AT_RISK') THEN
      UPDATE public.om_tickets SET sla_state = 'AT_RISK', updated_at = now()
       WHERE id = t.id;
      dedupe := 'om-operations:sla-at-risk:' || t.id::text;
      subj := jsonb_build_object('ticket_id', t.id, 'source_ref', t.source_ref,
        'priority', t.priority, 'work_type', t.work_type, 'region_id', t.region_id,
        'project_id', t.project_id, 'site_id', t.site_id,
        'work_order_record_id', t.work_order_record_id,
        'response_state', verdict ->> 'response_state',
        'resolution_state', verdict ->> 'resolution_state',
        'occurrence_key', dedupe, 'can_execute', false);
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES (dedupe, 'om_operations', 'sla_at_risk', subj,
              public.automation_event_subject_key(subj, dedupe))
      ON CONFLICT (dedupe_key) DO NOTHING;
      at_risk := at_risk + 1;
    END IF;
  END LOOP;
  -- AUTO-16 escalation ladder rides this sweep when its carrier landed.
  IF to_regprocedure('public.om_ticket_escalation_tick()') IS NOT NULL THEN
    EXECUTE 'SELECT public.om_ticket_escalation_tick()' INTO esc;
  END IF;
  RETURN jsonb_build_object('breached', breached, 'at_risk', at_risk,
    'escalation', esc, 'can_execute', false);
END $$;

-- AUTO-08: hourly telemetry door. Off settings return zero, never throw,
-- so the hourly policy tick stays green while telemetry is disabled.
CREATE OR REPLACE FUNCTION public.om_telemetry_hourly_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.om_telemetry_degradation_sweep(jsonb)') IS NULL THEN
    RETURN jsonb_build_object('proposals', 0, 'skipped', 'sweep_absent',
      'can_execute', false);
  END IF;
  IF coalesce((public.om_telemetry_settings() ->> 'enabled')::boolean, false) IS NOT TRUE
     AND coalesce((public.om_oss_settings() ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('proposals', 0, 'skipped', 'telemetry_off',
      'can_execute', false);
  END IF;
  RETURN public.om_telemetry_degradation_sweep('{}'::jsonb);
END $$;

-- AUTO-08: daily permits door, same off-is-zero contract.
CREATE OR REPLACE FUNCTION public.om_permits_daily_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce((public.om_permits_settings('om.leases_permits') ->> 'enabled')::boolean,
              false) IS NOT TRUE THEN
    RETURN jsonb_build_object('alerts_considered', 0, 'expired', 0,
      'skipped', 'permits_off', 'can_execute', false);
  END IF;
  RETURN public.om_permits_expiry_sweep();
END $$;

-- ---------------------------------------------------------- AUTO-09 alarm
-- One alarm occurrence -> at most one ticket. Storm: an open ticket of
-- the same site opened inside storm_window_minutes is the parent and the
-- new event links to it instead of opening a second work order.
CREATE OR REPLACE FUNCTION public.om_ticket_from_alarm(p_event uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e public.om_noc_events%ROWTYPE;
  s jsonb := public.om_oss_settings();
  storm int := greatest(coalesce((s ->> 'storm_window_minutes')::int, 15), 0);
  prio text; parent public.om_tickets%ROWTYPE; t public.om_tickets%ROWTYPE;
  wo uuid; dedupe text; subj jsonb; occ text;
BEGIN
  PERFORM public.arc19_caller_check('om_ticket_from_alarm');
  SELECT * INTO e FROM public.om_noc_events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'event_not_found',
      'can_execute', false);
  END IF;
  occ := e.id::text || ':' || to_char(e.started_at, 'YYYYMMDDHH24MISS');
  -- Restore: resolve the linked ticket pending confirmation, emit once
  -- per occurrence; a later re-raise reopens below.
  IF e.restored_at IS NOT NULL THEN
    IF e.ticket_id IS NOT NULL THEN
      UPDATE public.om_tickets
         SET status = 'resolved', resolved_at = coalesce(resolved_at, e.restored_at),
             paused_at = NULL, updated_at = now()
       WHERE id = e.ticket_id AND status IN ('open', 'in_progress', 'paused')
      RETURNING * INTO t;
      IF t.work_order_record_id IS NOT NULL THEN
        UPDATE public.register_records
           SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
                 'status', 'Resolved', 'pending_confirmation', true,
                 'alarm_restored_at', e.restored_at),
               updated_at = now()
         WHERE entity_id = t.work_order_record_id AND state <> 'voided';
      END IF;
    END IF;
    dedupe := 'om-oss:alarm-restored:' || occ;
    subj := jsonb_build_object('noc_event_id', e.id, 'ticket_id', e.ticket_id,
      'severity', e.severity, 'site_id', e.site_id, 'asset_id', e.asset_id,
      'region_id', e.region_id, 'project_id', e.project_id,
      'started_at', e.started_at, 'restored_at', e.restored_at,
      'occurrence_key', dedupe, 'can_execute', false);
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES (dedupe, 'om_oss', 'alarm_restored', subj,
            public.automation_event_subject_key(subj, dedupe))
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN jsonb_build_object('ticket', e.ticket_id IS NOT NULL,
      'ticket_id', e.ticket_id, 'restored', true, 'can_execute', false);
  END IF;
  -- Gates: configured severity, mapped site or asset, not planned, no
  -- approved maintenance window covering the site/project/region now.
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(s -> 'auto_ticket_severities') = 'array'
                        THEN s -> 'auto_ticket_severities' ELSE '["critical"]'::jsonb END) x
                  WHERE lower(btrim(x)) = lower(e.severity)) THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'severity_not_configured',
      'severity', e.severity, 'can_execute', false);
  END IF;
  IF e.site_id IS NULL AND e.asset_id IS NULL THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'unmapped',
      'can_execute', false);
  END IF;
  IF e.planned OR e.approved_maintenance THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'planned_or_maintenance',
      'can_execute', false);
  END IF;
  IF to_regclass('public.om_maintenance_windows') IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.om_maintenance_windows w
        WHERE w.status IN ('approved', 'active')
          AND w.starts_at <= now() AND w.ends_at > now()
          AND (w.scope_kind = 'system'
               OR (w.scope_kind = 'region' AND w.scope_ref = e.region_id::text)
               OR (w.scope_kind = 'site' AND w.site_id = e.site_id)
               OR (w.scope_kind = 'project' AND w.project_id = e.project_id))) THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'maintenance_window',
      'can_execute', false);
  END IF;
  prio := coalesce(nullif(s #>> ARRAY['severity_priority', lower(e.severity)], ''),
                   CASE lower(e.severity) WHEN 'critical' THEN 'P1'
                        WHEN 'high' THEN 'P2' WHEN 'low' THEN 'P4' ELSE 'P3' END);
  IF prio NOT IN ('P1', 'P2', 'P3', 'P4') THEN prio := 'P3'; END IF;
  -- Already linked: reopen after a restore, otherwise idempotent.
  IF e.ticket_id IS NOT NULL THEN
    SELECT * INTO t FROM public.om_tickets WHERE id = e.ticket_id FOR UPDATE;
    IF t.id IS NOT NULL AND t.status IN ('resolved', 'closed') THEN
      UPDATE public.om_tickets
         SET status = 'open', resolved_at = NULL, closed_at = NULL,
             sla_state = 'WITHIN', breached_at = NULL, updated_at = now()
       WHERE id = t.id RETURNING * INTO t;
      IF t.work_order_record_id IS NOT NULL THEN
        UPDATE public.register_records
           SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
                 'status', 'Reopened', 'pending_confirmation', false),
               updated_at = now()
         WHERE entity_id = t.work_order_record_id AND state <> 'voided';
      END IF;
      RETURN jsonb_build_object('ticket', true, 'ticket_id', t.id,
        'reopened', true, 'can_execute', false);
    END IF;
    RETURN jsonb_build_object('ticket', t.id IS NOT NULL, 'ticket_id', e.ticket_id,
      'existing', true, 'can_execute', false);
  END IF;
  -- Storm parent: open ticket, same site, opened inside the window.
  IF e.site_id IS NOT NULL AND storm > 0 THEN
    SELECT * INTO parent FROM public.om_tickets
     WHERE site_id = e.site_id AND status IN ('open', 'in_progress', 'paused')
       AND opened_at >= now() - make_interval(mins => storm)
     ORDER BY opened_at DESC LIMIT 1 FOR UPDATE;
    IF parent.id IS NOT NULL THEN
      UPDATE public.om_noc_events SET ticket_id = parent.id, updated_at = now()
       WHERE id = e.id;
      RETURN jsonb_build_object('ticket', true, 'ticket_id', parent.id,
        'storm_parent', true, 'can_execute', false);
    END IF;
  END IF;
  wo := public.om_ops_cwo_ensure(jsonb_build_object(
    'dedupe', 'om-alarm:' || occ, 'source', 'om_oss_alarm',
    'site_id', e.site_id, 'region_id', e.region_id,
    'data', jsonb_build_object(
      'wo_no', 'ALM-' || upper(substr(e.id::text, 1, 8)) || '-'
               || to_char(e.started_at, 'YYYYMMDD'),
      'title', left('Alarm ' || coalesce(e.alarm_code, 'alarm') || ' ('
                    || e.severity || ')'
                    || CASE WHEN e.site_code IS NOT NULL
                            THEN ' at ' || e.site_code ELSE '' END, 300),
      'description', 'Auto ticket from NOC alarm ' || coalesce(e.alarm_code, '')
                     || ' severity ' || e.severity,
      'work_type', 'Corrective', 'source', 'Alarm',
      'source_register', 'om_noc_events', 'noc_event_id', e.id::text,
      'priority', CASE prio WHEN 'P1' THEN 'Critical' WHEN 'P2' THEN 'High'
                            WHEN 'P4' THEN 'Low' ELSE 'Medium' END,
      'status', 'Reported', 'reported_date', to_char(e.started_at, 'YYYY-MM-DD'))));
  IF wo IS NULL THEN
    RETURN jsonb_build_object('ticket', false, 'reason', 'register_unavailable',
      'can_execute', false);
  END IF;
  INSERT INTO public.om_tickets
    (source_ref, region_id, project_id, site_id, severity, status, opened_at,
     priority, work_type, work_order_record_id, noc_event_id)
  VALUES ('alarm:' || occ, e.region_id, e.project_id, e.site_id, e.severity,
          'open', now(), prio, 'fault', wo, e.id)
  ON CONFLICT (source_ref) DO UPDATE SET updated_at = now()
  RETURNING * INTO t;
  UPDATE public.om_noc_events SET ticket_id = t.id, updated_at = now() WHERE id = e.id;
  RETURN jsonb_build_object('ticket', true, 'ticket_id', t.id,
    'work_order_record_id', wo, 'priority', prio, 'created', true,
    'can_execute', false);
END $$;

-- Ingest replacement: the 999751 body with two hooks only -- the Outbox
-- occurrence key carries event id + active occurrence start, and
-- om_ticket_from_alarm runs in the same transaction before return.
CREATE OR REPLACE FUNCTION public.om_oss_alarm_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_oss_settings();
  r public.om_noc_events%ROWTYPE;
  v_dedupe text;
  v_mapped boolean;
  v_site uuid;
  v_asset uuid;
  v_policy text := coalesce(nullif(p ->> 'conflict_policy', ''), 'source_wins');
  subj jsonb;
  occ text;
  auto_ticket jsonb;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((s ->> 'enabled')::boolean, false) IS NOT TRUE
     AND NOT EXISTS (SELECT 1 FROM public.settings
                      WHERE key IN ('om.snmp_syslog', 'om.kafka_mqtt_bridge')
                        AND coalesce((value ->> 'enabled')::boolean, false)) THEN
    RAISE EXCEPTION 'connector ingestion is switched off (om.oss_ingestion / om.snmp_syslog / om.kafka_mqtt_bridge)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  v_dedupe := coalesce(nullif(p ->> 'dedupe_key', ''),
    'oss:' || coalesce(p ->> 'source_system', 'oss') || ':' ||
    coalesce(p ->> 'site_id', p ->> 'site_code', 'unmapped') || ':' ||
    coalesce(p ->> 'alarm_code', 'alarm'));
  v_site := nullif(p ->> 'site_id', '')::uuid;
  IF v_site IS NULL AND nullif(btrim(p ->> 'site_code'), '') IS NOT NULL
     AND to_regclass('public.sites') IS NOT NULL THEN
    SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END INTO v_site
      FROM public.sites WHERE site_code = btrim(p ->> 'site_code');
  END IF;
  v_asset := nullif(p ->> 'asset_id', '')::uuid;
  IF v_asset IS NULL AND nullif(btrim(p ->> 'asset_ref'), '') IS NOT NULL
     AND to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    EXECUTE 'SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END
               FROM public.asset_lifecycle
              WHERE asset_ref = $1 OR code = $1'
      INTO v_asset USING btrim(p ->> 'asset_ref');
  END IF;
  v_mapped := v_site IS NOT NULL OR v_asset IS NOT NULL;
  SELECT * INTO r FROM public.om_noc_events
   WHERE source_ref = p ->> 'source_ref'
      OR (dedupe_key = v_dedupe AND restored_at IS NULL)
   ORDER BY (source_ref = p ->> 'source_ref') DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    IF v_policy = 'reject'
       AND (r.severity IS DISTINCT FROM coalesce(nullif(p ->> 'severity', ''), r.severity)
            OR (v_asset IS NOT NULL AND r.asset_id IS NOT NULL AND r.asset_id <> v_asset)
            OR (v_site IS NOT NULL AND r.site_id IS NOT NULL AND r.site_id <> v_site)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'mapping_conflict',
        'id', r.id, 'conflict_policy', v_policy, 'can_execute', false);
    END IF;
    UPDATE public.om_noc_events SET
      occurrence_count = occurrence_count + CASE
        WHEN (p ->> 'started_at')::timestamptz > coalesce(last_seen_at, started_at) THEN 1 ELSE 0 END,
      last_seen_at = GREATEST(coalesce(last_seen_at, started_at), (p ->> 'started_at')::timestamptz),
      severity = CASE WHEN v_policy = 'local_wins' THEN severity
                      ELSE coalesce(nullif(p ->> 'severity', ''), severity) END,
      site_id = coalesce(site_id, v_site),
      asset_id = coalesce(asset_id, v_asset),
      custom = CASE WHEN v_policy = 'local_wins'
                      THEN coalesce(p -> 'custom', '{}'::jsonb) || custom
                      ELSE custom || coalesce(p -> 'custom', '{}'::jsonb) END,
      mapping_state = CASE WHEN coalesce(site_id, v_site) IS NOT NULL
                             OR coalesce(asset_id, v_asset) IS NOT NULL
                           THEN 'mapped' ELSE mapping_state END,
      restored_at = CASE
        WHEN nullif(p ->> 'restored_at', '') IS NOT NULL THEN (p ->> 'restored_at')::timestamptz
        WHEN r.restored_at IS NOT NULL AND (p ->> 'started_at')::timestamptz > r.restored_at THEN NULL
        ELSE restored_at END,
      started_at = CASE
        WHEN r.restored_at IS NOT NULL AND nullif(p ->> 'restored_at', '') IS NULL
             AND (p ->> 'started_at')::timestamptz > r.restored_at
        THEN (p ->> 'started_at')::timestamptz ELSE started_at END,
      updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
  ELSE
    BEGIN
      INSERT INTO public.om_noc_events
        (source_ref, region_id, project_id, site_id, site_code, severity, alarm_code,
         planned, started_at, restored_at, asset_id, serial_id, source_system,
         dedupe_key, occurrence_count, last_seen_at, mapping_state, custom)
      VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
              nullif(p ->> 'project_id', '')::uuid, v_site,
              nullif(p ->> 'site_code', ''), coalesce(nullif(p ->> 'severity', ''), 'medium'),
              nullif(p ->> 'alarm_code', ''), coalesce((p ->> 'planned')::boolean, false),
              (p ->> 'started_at')::timestamptz, nullif(p ->> 'restored_at', '')::timestamptz,
              v_asset, nullif(p ->> 'serial_id', '')::uuid,
              coalesce(nullif(p ->> 'source_system', ''), 'oss'), v_dedupe, 1,
              (p ->> 'started_at')::timestamptz,
              CASE WHEN v_mapped THEN 'mapped' ELSE 'unmapped' END,
              coalesce(p -> 'custom', '{}'::jsonb))
      ON CONFLICT (source_ref) DO UPDATE SET updated_at = now()
      RETURNING * INTO r;
    EXCEPTION WHEN unique_violation THEN
      UPDATE public.om_noc_events
         SET occurrence_count = occurrence_count + 1, updated_at = now()
       WHERE dedupe_key = v_dedupe AND restored_at IS NULL
      RETURNING * INTO r;
      IF r.id IS NULL THEN RAISE; END IF;
    END;
  END IF;
  occ := r.id::text || ':' || to_char(r.started_at, 'YYYYMMDDHH24MISS');
  subj := jsonb_build_object('noc_event_id', r.id, 'dedupe_key', v_dedupe,
    'severity', r.severity, 'mapping_state', r.mapping_state,
    'occurrence_count', r.occurrence_count, 'region_id', r.region_id,
    'project_id', r.project_id, 'site_id', r.site_id, 'asset_id', r.asset_id,
    'started_at', r.started_at, 'restored_at', r.restored_at,
    'occurrence_key', 'om-oss:alarm:' || occ, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-oss:alarm:' || occ, 'om_oss', 'alarm_ingested', subj,
          public.automation_event_subject_key(subj, 'om-oss:alarm:' || occ))
  ON CONFLICT (dedupe_key) DO NOTHING;
  auto_ticket := public.om_ticket_from_alarm(r.id);
  SELECT * INTO r FROM public.om_noc_events WHERE id = r.id;
  RETURN to_jsonb(r) || jsonb_build_object('auto_ticket', auto_ticket,
    'can_execute', false);
END $$;

-- Event coverage: the new events are declared on their existing sources.
DO $$ BEGIN
  IF to_regclass('public.automation_event_coverage_registry') IS NOT NULL THEN
    UPDATE public.automation_event_coverage_registry
       SET events = ARRAY(SELECT DISTINCT unnest(events || ARRAY['sla_at_risk']))
     WHERE source = 'om_operations';
    UPDATE public.automation_event_coverage_registry
       SET events = ARRAY(SELECT DISTINCT unnest(events || ARRAY['alarm_restored']))
     WHERE source = 'om_oss';
  END IF;
END $$;

-- Grants: doors to the app role, internal helper never granted; the
-- definer role gets table access + door policies like 12820.
DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_oss_settings()', 'om_ops_pm_generate_due()',
      'om_ops_sla_sweep()', 'om_telemetry_hourly_tick()',
      'om_permits_daily_tick()', 'om_ticket_from_alarm(uuid)',
      'om_oss_alarm_ingest(jsonb)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF to_regprocedure('public.om_ops_cwo_ensure(jsonb)') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE 'ALTER FUNCTION public.om_ops_cwo_ensure(jsonb) OWNER TO sham_definer';
    END IF;
    EXECUTE 'REVOKE ALL ON FUNCTION public.om_ops_cwo_ensure(jsonb) FROM PUBLIC';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    FOREACH f IN ARRAY ARRAY['om_tickets', 'om_noc_events', 'om_pm_plans',
        'om_pm_dues', 'om_maintenance_windows', 'job_registry'] LOOP
      IF to_regclass('public.' || f) IS NULL THEN CONTINUE; END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', f);
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                      AND tablename = f AND policyname = f || '_door_sham') THEN
        EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)',
                       f || '_door_sham', f);
      END IF;
    END LOOP;
  END IF;
END $$;

$b12840body$;
END $b12840$;
