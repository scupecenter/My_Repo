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

-- Kill-switch first check in the five writers that lacked it. Each
-- body is patched in place once (idempotent: a body already naming
-- engines_kill_switch_on is left alone); a missing function (carrier
-- not landed) is skipped, never invented.
DO $link11$
DECLARE
  spec record; def text; guard text;
BEGIN
  FOR spec IN
    SELECT * FROM (VALUES
      ('link_rule_open_drafts(uuid)',
       'IF public.engines_kill_switch_on() THEN RETURN jsonb_build_object(''status'', ''suppressed'', ''opened'', 0, ''reason'', ''engines_kill_switch'', ''can_execute'', false); END IF;'),
      ('link_triggers_run()',
       'IF public.engines_kill_switch_on() THEN RETURN 0; END IF;'),
      ('governance_automation_run()',
       'IF public.engines_kill_switch_on() THEN RETURN jsonb_build_object(''status'', ''suppressed'', ''total'', 0, ''reason'', ''engines_kill_switch''); END IF;'),
      ('alert_rules_run(date)',
       'IF public.engines_kill_switch_on() THEN RETURN 0; END IF;'),
      ('register_approval_task_link_trg()',
       'IF public.engines_kill_switch_on() THEN RETURN NEW; END IF;')
    ) AS v(sig, guard)
  LOOP
    IF to_regprocedure('public.' || spec.sig) IS NULL THEN CONTINUE; END IF;
    def := pg_get_functiondef(('public.' || spec.sig)::regprocedure);
    IF position('engines_kill_switch_on' IN def) > 0 THEN CONTINUE; END IF;
    IF position(E'\nBEGIN\n' IN def) = 0 THEN
      RAISE EXCEPTION 'LINK-11: no BEGIN anchor in %', spec.sig;
    END IF;
    def := replace(def, E'\nBEGIN\n', E'\nBEGIN\n  -- LINK-11: emergency stop first; write nothing while on.\n  ' || spec.guard || E'\n');
    EXECUTE def;
    def := pg_get_functiondef(('public.' || spec.sig)::regprocedure);
    IF position('engines_kill_switch_on' IN def) = 0 THEN
      RAISE EXCEPTION 'LINK-11: kill-switch guard did not land in %', spec.sig;
    END IF;
  END LOOP;
END $link11$;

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
