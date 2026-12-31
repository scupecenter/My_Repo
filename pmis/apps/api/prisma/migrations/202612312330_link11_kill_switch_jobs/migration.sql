-- LINK-11: with the kill switch on, a job that emits an event is not
-- rolled back. automation_emit_event / automation_emit_dispatch wrote
-- the automation_event_suppressed audit row through log_audit_write,
-- which needs a signed-in user, so a signed job with no user crashed
-- ('no signed-in actor') and its whole transaction rolled back. Both
-- doors now write through automation_audit_write (actor or signed
-- job, job_name stamped). The five automation writers that never
-- checked the switch now check engines_kill_switch_on() first and
-- return suppressed/0/NEW without writing: link_rule_open_drafts,
-- link_triggers_run, governance_automation_run, alert_rules_run and
-- the register_approval_task_link_trg trigger. User writes and
-- unrelated jobs finish normally; no automation writes a record
-- while the switch is on. Activation: Automation flows > Stop all
-- (engines.kill_switch in Settings). Stacked on LINK-08 (#4593);
-- emit/dispatch bodies are the LINK-05 bodies with only the audit
-- door changed. Mirror: db/sql/202612312330_link11_kill_switch_jobs.sql
-- (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.automation_emit_event(p_source text, p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  subj jsonb := coalesce(p_subject, '{}'::jsonb); key text; v_seq bigint; inserted boolean;
  guard jsonb; actor text; tower_gate jsonb;
  prior_emit text := coalesce(current_setting('app.automation_emit', true), '');
  prior_depth text := coalesce(current_setting('app.automation_emit_depth', true), '');
BEGIN
  actor := coalesce(nullif(btrim(subj ->> 'actor'), ''),
                    nullif(btrim(subj ->> 'origin_actor'), ''),
                    nullif(public.app_ctx_get('job_name'), ''),
                    public.app_actor()::text, p_source);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    -- No signed context: keep the 4297 contract exactly (dispatch answers
    -- 'off', or the intake check below raises). The guard never invents
    -- an actor and never breaks an emitting engine.
    guard := jsonb_build_object('decision', 'accepted', 'accepted', true,
      'correlation_id', gen_random_uuid(), 'origin_actor', actor, 'actor', actor,
      'hop_depth', coalesce((subj ->> 'hop_depth')::int, 0),
      'max_hop_depth', coalesce((subj ->> 'max_hop_depth')::int, 8), 'reason', 'no_signed_context');
  ELSE
  guard := public.automation_event_guard(jsonb_build_object(
    'origin_actor', coalesce(nullif(btrim(subj ->> 'origin_actor'), ''), actor),
    'actor', actor,
    'correlation_id', subj ->> 'correlation_id',
    'source', p_source, 'event', p_event,
    'subject_key', public.automation_event_subject_key(subj, p_dedupe),
    'hop_depth', coalesce((subj ->> 'hop_depth')::int, 0),
    'max_hop_depth', (subj ->> 'max_hop_depth')::int));
  END IF;
  IF guard ->> 'decision' IN ('suppressed_echo', 'suppressed_hop') THEN
    RETURN jsonb_build_object('status', guard ->> 'decision', 'source', p_source, 'event', p_event,
      'guard', guard);
  END IF;
  subj := subj || jsonb_build_object(
    'origin_actor', guard ->> 'origin_actor', 'actor', guard ->> 'actor',
    'correlation_id', guard ->> 'correlation_id',
    'hop_depth', (guard ->> 'hop_depth')::int, 'max_hop_depth', (guard ->> 'max_hop_depth')::int);
  -- Item 29 (999998): tower gate governs intake, fail-closed.
  tower_gate := public.automation_tower_flows_gate();
  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN public.automation_emit_dispatch(p_source, p_event, subj, p_dedupe)
      || jsonb_build_object('guard', guard, 'tower_gate', tower_gate);
  END IF;
  IF NOT public.automation_orchestration_enabled('outbox')
     AND coalesce((tower_gate ->> 'allowed')::boolean, false) THEN
    RETURN public.automation_emit_dispatch(p_source, p_event, subj, p_dedupe)
      || jsonb_build_object('guard', guard, 'tower_gate', tower_gate);
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation emit: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_source, '') !~ '^[a-z][a-z0-9_]{1,60}$' OR coalesce(p_event, '') !~ '^[a-z][a-z0-9_]{1,60}$'
     OR length(btrim(coalesce(p_dedupe, ''))) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/event', 'code', 'invalid', 'message', 'source and event are codes; dedupe is 1 to 200 chars.'))));
  END IF;
  key := coalesce(nullif(btrim(subj ->> 'occurrence_key'), ''), btrim(p_dedupe));
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, origin_actor, correlation_id, hop_depth, max_hop_depth)
  VALUES (key, p_source, p_event, subj, public.automation_event_subject_key(subj, key),
          guard ->> 'origin_actor', (guard ->> 'correlation_id')::uuid,
          (guard ->> 'hop_depth')::int, (guard ->> 'max_hop_depth')::int)
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING seq INTO v_seq;
  inserted := v_seq IS NOT NULL;
  IF NOT inserted THEN
    SELECT seq INTO v_seq FROM public.automation_event_outbox WHERE dedupe_key = key;
  END IF;
  -- LINK-05: queue only. No drain inside the caller's transaction and
  -- no flag left set: the bus job drains, so every write in a bulk
  -- transaction emits its own event and chains advance hop by hop.
  IF coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE
     AND EXISTS (SELECT 1 FROM public.automation_event_outbox ob
                  WHERE ob.dedupe_key = key AND ob.status = 'pending')
     AND NOT EXISTS (SELECT 1 FROM public.audit_log al
                      WHERE al.action = 'automation_event_suppressed'
                        AND al.after ->> 'occurrence' = 'event:' || key) THEN
    PERFORM public.automation_audit_write('automation_event_suppressed', 'automation_event', v_seq::text, NULL,
      jsonb_build_object('source', p_source, 'event', p_event, 'seq', v_seq,
        'occurrence', 'event:' || key, 'dedupe_key', key,
        'engine', 'automation_flows', 'decision', 'suppressed',
        'reason', tower_gate ->> 'reason'),
      'engine settings suppressed automation dispatch; event queued pending');
  END IF;
  PERFORM set_config('app.automation_emit', prior_emit, true);
  PERFORM set_config('app.automation_emit_depth', prior_depth, true);
  RETURN jsonb_build_object('status', CASE WHEN inserted THEN 'queued' ELSE 'duplicate' END,
    'source', p_source, 'event', p_event, 'dedupe_key', key, 'seq', v_seq,
    'subject_key', public.automation_event_subject_key(subj, key),
    'outbox', jsonb_build_object('status', 'queued', 'drained', false),
    'guard', guard,
    'suppressed', coalesce((tower_gate ->> 'suppressed')::boolean, false),
    'tower_gate', tower_gate);
END $$;

CREATE OR REPLACE FUNCTION public.automation_emit_dispatch(p_source text, p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f public.automation_flows; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  v_target text; v_period_key text; flows_n int := 0; fired_n int := 0; actions_n int := 0; n int;
  errs jsonb := '[]'::jsonb; tower_gate jsonb; ev text; lr_res jsonb;
  prior_emit text := coalesce(current_setting('app.automation_emit', true), '');
  prior_depth text := coalesce(current_setting('app.automation_emit_depth', true), '');
  prior_corr text := coalesce(current_setting('app.automation_correlation', true), '');
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation emit: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_source, '') !~ '^[a-z][a-z0-9_]{1,60}$' OR coalesce(p_event, '') !~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$'
     OR length(btrim(coalesce(p_dedupe, ''))) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/event', 'code', 'invalid', 'message', 'source and event are codes; dedupe is 1 to 200 chars.'))));
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN jsonb_build_object('status', 'off', 'source', p_source, 'event', p_event, 'flows', 0, 'fired', 0, 'actions', 0);
  END IF;
  -- AUTO-05: normalise the emitted name once; stored names are normalised
  -- in the match below, so gate_decided and pmo.gate_decided are one event.
  ev := coalesce(public.queue_normalize_event(p_event), p_event);
  -- AUTO-19/AUTO-18 gate: tower + engines kill switch (gate redefined below).
  tower_gate := public.automation_tower_flows_gate();
  IF coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'suppressed', 'suppressed', true,
      'source', p_source, 'event', ev, 'flows', 0, 'fired', 0, 'actions', 0,
      'decision', 'suppressed', 'reason', tower_gate ->> 'reason');
  END IF;
  PERFORM set_config('app.automation_emit_depth',
    (coalesce(nullif(current_setting('app.automation_emit_depth', true), ''), '0')::int + 1)::text, true);
  PERFORM set_config('app.automation_emit', '1', true);
  PERFORM set_config('app.automation_correlation',
    coalesce(nullif(subj ->> 'correlation_id', ''), prior_corr), true);
  -- LINK-03: queued open-draft approvals execute here, in the drain,
  -- never in the approver's transaction. A rule failure returns in
  -- errors so the drain retries and finally dead-letters the event.
  IF p_source = 'link_rules' AND p_event = 'link_rule_approval' THEN
    BEGIN
      lr_res := public.link_rule_open_drafts((subj ->> 'source_entity_id')::uuid);
      PERFORM set_config('app.automation_emit', prior_emit, true);
      PERFORM set_config('app.automation_emit_depth', prior_depth, true);
      PERFORM set_config('app.automation_correlation', prior_corr, true);
      RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event,
        'flows', 1, 'fired', CASE WHEN coalesce((lr_res ->> 'opened')::int, 0) > 0 THEN 1 ELSE 0 END,
        'actions', coalesce((lr_res ->> 'opened')::int, 0),
        'errors', coalesce(lr_res -> 'errors', '[]'::jsonb), 'link_rules', lr_res);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.automation_emit', prior_emit, true);
      PERFORM set_config('app.automation_emit_depth', prior_depth, true);
      PERFORM set_config('app.automation_correlation', prior_corr, true);
      RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event,
        'flows', 1, 'fired', 0, 'actions', 0,
        'errors', jsonb_build_array(jsonb_build_object('flow', 'link_rules',
          'error', left(SQLERRM, 500))));
    END;
  END IF;
  v_target := coalesce(nullif(subj ->> 'record_id', ''), nullif(subj ->> 'decision_id', ''), nullif(subj ->> 'demand_id', ''),
                     nullif(subj ->> 'project_id', ''), nullif(subj ->> 'subject_id', ''), nullif(subj ->> 'target', ''), p_dedupe);
  -- Canonical, layer-free occurrence identity (P4): occurrence_key wins; source/event never split it.
  v_period_key := 'event:' || coalesce(nullif(btrim(subj ->> 'occurrence_key'), ''), btrim(p_dedupe));
  FOR f IN SELECT * FROM public.automation_flows x WHERE x.enabled AND (
      (x.trigger ->> 'kind' = 'pmo_event' AND p_source = 'pmo' AND coalesce(public.queue_normalize_event(x.trigger ->> 'event'), x.trigger ->> 'event') = ev
        AND (NOT (x.trigger ? 'project_id') OR x.trigger ->> 'project_id' = subj ->> 'project_id')
        AND (NOT (x.trigger ? 'portfolio_id') OR x.trigger ->> 'portfolio_id' = subj ->> 'portfolio_id'))
      OR (x.trigger ->> 'kind' = 'engine_event' AND x.trigger ->> 'source' = p_source AND coalesce(public.queue_normalize_event(x.trigger ->> 'event'), x.trigger ->> 'event') = ev)
      OR (x.trigger ->> 'kind' = 'settings_changed' AND p_source = 'settings' AND p_event = 'settings_changed'
          AND (NOT (x.trigger ? 'setting_key') OR x.trigger ->> 'setting_key' = subj ->> 'setting_key')
          AND (NOT (x.trigger ? 'key_prefix') OR subj ->> 'setting_key' LIKE (x.trigger ->> 'key_prefix') || '%'))
      OR (x.trigger ->> 'kind' = 'record_event' AND p_source = 'register'
          AND (NOT (x.trigger ? 'register_key') OR x.trigger ->> 'register_key' = subj ->> 'register_key')
          AND x.trigger ->> 'event' = p_event
          AND ((x.trigger ->> 'event') <> 'field_changed' OR x.trigger ->> 'field' = subj ->> 'field'))
    ) ORDER BY x.code LOOP
    flows_n := flows_n + 1;
    BEGIN
      n := public.automation_flow_fire(f.id, v_period_key, v_target, subj || jsonb_build_object('source', p_source, 'event', p_event));
      IF n > 0 THEN fired_n := fired_n + 1; actions_n := actions_n + n;
      ELSIF n < 0 THEN
        -- LINK-07: recorded core failure returned for drain retry.
        errs := errs || jsonb_build_object('flow', f.code, 'error',
          coalesce((SELECT x.error FROM public.automation_flow_fires x
                     WHERE x.rule_id = f.id AND x.period_key = v_period_key
                       AND x.status = 'failed'
                     ORDER BY x.fired_at DESC LIMIT 1), 'core action failed'));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      errs := errs || jsonb_build_object('flow', f.code, 'error', left(SQLERRM, 500));
    END;
  END LOOP;
  IF flows_n > 0 AND NOT EXISTS (SELECT 1 FROM public.audit_log al WHERE al.action = 'automation_event_emit' AND al.after ->> 'occurrence' = v_period_key AND al.after ->> 'target' = v_target) THEN
    PERFORM public.automation_audit_write('automation_event_emit', 'automation_flow', NULL, NULL,
      jsonb_build_object('source', p_source, 'event', ev, 'target', v_target, 'occurrence', v_period_key, 'flows', flows_n, 'fired', fired_n, 'actions', actions_n, 'errors', errs),
      'orchestration event intake');
  END IF;
  -- LINK-05: restore the caller's flag/depth/correlation exactly.
  PERFORM set_config('app.automation_emit', prior_emit, true);
  PERFORM set_config('app.automation_emit_depth', prior_depth, true);
  PERFORM set_config('app.automation_correlation', prior_corr, true);
  RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event, 'target', v_target,
                            'flows', flows_n, 'fired', fired_n, 'actions', actions_n, 'errors', errs);
END $$;

-- Kill-switch first check in the five writers that lacked it, without
-- reading or patching a stored function definition (ARC-03): the five
-- writers are catalogue rows (cat_enum_item, catalogue
-- engines_kill_switch_writer), the four callable writers keep their
-- exact bodies under a *_link11_impl name behind a same-name wrapper
-- that answers suppressed/0 while the switch is on, and the approval
-- trigger function is redefined in full below with the same guard.
-- The impl doors are not executable by the app roles, so no caller
-- can bypass the wrapper; a missing writer (carrier not landed) is
-- skipped, never invented.
DO $link11cat$ BEGIN
  IF to_regprocedure('public.cat_enum_item_upsert(text,text,jsonb,integer,text)') IS NOT NULL THEN
    PERFORM public.cat_enum_item_upsert('engines_kill_switch_writer', 'link_rule_open_drafts',
      '{"signature":"link_rule_open_drafts(uuid)","suppressed":{"status":"suppressed","opened":0,"reason":"engines_kill_switch","can_execute":false}}'::jsonb,
      10, '202612312330_link11_kill_switch_jobs');
    PERFORM public.cat_enum_item_upsert('engines_kill_switch_writer', 'link_triggers_run',
      '{"signature":"link_triggers_run()","suppressed":0}'::jsonb,
      20, '202612312330_link11_kill_switch_jobs');
    PERFORM public.cat_enum_item_upsert('engines_kill_switch_writer', 'governance_automation_run',
      '{"signature":"governance_automation_run()","suppressed":{"status":"suppressed","total":0,"reason":"engines_kill_switch"}}'::jsonb,
      30, '202612312330_link11_kill_switch_jobs');
    PERFORM public.cat_enum_item_upsert('engines_kill_switch_writer', 'alert_rules_run',
      '{"signature":"alert_rules_run(date)","suppressed":0}'::jsonb,
      40, '202612312330_link11_kill_switch_jobs');
    PERFORM public.cat_enum_item_upsert('engines_kill_switch_writer', 'register_approval_task_link_trg',
      '{"signature":"register_approval_task_link_trg()","suppressed":"return_new"}'::jsonb,
      50, '202612312330_link11_kill_switch_jobs');
  END IF;
END $link11cat$;

DO $link11wrap$ DECLARE spec record;
BEGIN
  FOR spec IN
    SELECT * FROM (VALUES
      ('link_rule_open_drafts(uuid)', 'link_rule_open_drafts_link11_impl'),
      ('link_triggers_run()', 'link_triggers_run_link11_impl'),
      ('governance_automation_run()', 'governance_automation_run_link11_impl'),
      ('alert_rules_run(date)', 'alert_rules_run_link11_impl')
    ) AS v(sig, impl)
  LOOP
    IF to_regprocedure('public.' || spec.sig) IS NOT NULL
       AND to_regprocedure('public.' || spec.impl || substr(spec.sig, position('(' IN spec.sig))) IS NULL THEN
      EXECUTE format('ALTER FUNCTION public.%s RENAME TO %I', spec.sig, spec.impl);
    END IF;
  END LOOP;
END $link11wrap$;

CREATE OR REPLACE FUNCTION public.link_rule_open_drafts(p_source uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.engines_kill_switch_on() THEN
    RETURN jsonb_build_object('status', 'suppressed', 'opened', 0,
      'reason', 'engines_kill_switch', 'can_execute', false);
  END IF;
  RETURN public.link_rule_open_drafts_link11_impl(p_source);
END $$;

CREATE OR REPLACE FUNCTION public.link_triggers_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.engines_kill_switch_on() THEN RETURN 0; END IF;
  RETURN public.link_triggers_run_link11_impl();
END $$;

CREATE OR REPLACE FUNCTION public.governance_automation_run() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.engines_kill_switch_on() THEN
    RETURN jsonb_build_object('status', 'suppressed', 'total', 0,
      'reason', 'engines_kill_switch');
  END IF;
  RETURN public.governance_automation_run_link11_impl();
END $$;

CREATE OR REPLACE FUNCTION public.alert_rules_run(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.engines_kill_switch_on() THEN RETURN 0; END IF;
  RETURN public.alert_rules_run_link11_impl(p_day);
END $$;

CREATE OR REPLACE FUNCTION public.register_approval_task_link_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE task record; code text;
BEGIN
  -- LINK-11: emergency stop first; write nothing while on. ARC-19:
  -- only a signed-in actor, a signed job, or a legacy internal
  -- context links a task; the approval itself always stands.
  IF public.engines_kill_switch_on() THEN RETURN NEW; END IF;
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RETURN NEW;
  END IF;
  IF NEW.state <> 'approved' OR NEW.task_id IS NOT NULL OR NEW.site_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF to_regclass('public.register_task_sources') IS NULL
     OR to_regclass('public.task_instances') IS NULL THEN
    RETURN NEW;
  END IF;
  IF to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
     OR NOT public.automation_orchestration_enabled('transition') THEN
    RETURN NEW;
  END IF;
  SELECT s.task_code INTO code FROM public.register_task_sources s
   WHERE s.register_key = NEW.register_key AND s.is_active
     AND (s.data_eq IS NULL OR NEW.data @> s.data_eq)
   ORDER BY s.sort_order LIMIT 1;
  IF code IS NULL THEN RETURN NEW; END IF;
  SELECT t.* INTO task FROM public.task_instances t
    JOIN public.task_definitions d ON d.id = t.task_def_id AND d.code = code
   WHERE t.site_id = NEW.site_id
     AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
   ORDER BY t.created_at LIMIT 1 FOR UPDATE;
  IF task.id IS NULL THEN RETURN NEW; END IF;
  UPDATE public.register_records SET task_id = task.id, updated_at = now()
   WHERE id = NEW.id AND task_id IS NULL;
  IF coalesce(task.levels_required, 1) <= 1 THEN
    UPDATE public.task_instances
       SET state = 'approved', actual_date = public.cal_today(),
           approved_date = public.cal_today(), current_level = levels_required,
           version = version + 1, updated_at = now(),
           values = coalesce(values, '{}'::jsonb) || jsonb_build_object(
             'automation_completed', jsonb_build_object(
               'source_entity_id', NEW.entity_id, 'auto_linked', true,
               'can_execute', false))
     WHERE id = task.id;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('register_approval_task_linked', 'register_record', NEW.entity_id::text,
    jsonb_build_object('task_id', task.id, 'task_code', code,
      'closed', coalesce(task.levels_required, 1) <= 1, 'can_execute', false),
    'AUTO-12 (999608): approval auto-linked the open workflow task.');
  RETURN NEW;
END $$;

DO $link11grants$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'link_rule_open_drafts(uuid)', 'link_triggers_run()',
    'governance_automation_run()', 'alert_rules_run(date)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'link_rule_open_drafts_link11_impl(uuid)', 'link_triggers_run_link11_impl()',
    'governance_automation_run_link11_impl()', 'alert_rules_run_link11_impl(date)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
  IF to_regprocedure('public.register_approval_task_link_trg()') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      ALTER FUNCTION public.register_approval_task_link_trg() OWNER TO sham_definer;
    END IF;
    REVOKE ALL ON FUNCTION public.register_approval_task_link_trg() FROM PUBLIC;
  END IF;
END $link11grants$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'automation_emit_event(text,text,jsonb,text)',
    'automation_emit_dispatch(text,text,jsonb,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
