-- LINK-05: every register write emits; chains advance hop by hop.
-- automation_emit_event set app.automation_emit='1' for the rest of
-- the transaction and drained inline, and the register emitters
-- returned early while it was set: a 100-row import emitted one event
-- and a flow-created record emitted nothing, so chain B never started.
-- Now the intake queues only (the bus job drains), dispatch restores
-- the caller's flag/depth/correlation exactly, the three register
-- emitters no longer early-return on the flag, and loop control is
-- hop_depth + correlation_id stamped from register_records.origin
-- (actor = the creating flow, so the guard's echo rule stops a
-- self-triggering rule while distinct flows chain to max depth).
-- register_effect_enqueue_trg also queues only.
-- Mirror: db/sql/202612312210_link05_emit_restore.sql (byte-identical).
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
    PERFORM public.log_audit_write('automation_event_suppressed', 'automation_event', v_seq::text, NULL,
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
      IF n > 0 THEN fired_n := fired_n + 1; actions_n := actions_n + n; END IF;
    EXCEPTION WHEN OTHERS THEN
      DELETE FROM public.automation_flow_fires WHERE rule_id = f.id AND automation_flow_fires.period_key = v_period_key AND automation_flow_fires.target = v_target;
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

CREATE OR REPLACE FUNCTION public.site_hub_source_event_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; key text; proj uuid; subj jsonb; emit_err text; res jsonb;
BEGIN
  -- No blanket exception swallow: a guard/read failure here fails the
  -- write atomically rather than silently losing its event. Only the
  -- emit call below is caught, and only to record it for one retry.
    -- LINK-05: no flag early-return. A flow-created record emits its
    -- own event (chain step); hop_depth/correlation from origin and
    -- the event guard bound the chain, not a transaction flag.
    IF public.app_actor() IS NULL
       AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
      RETURN NULL;
    END IF;
    IF NOT public.automation_orchestration_enabled('event_intake') THEN
      RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.data IS NOT DISTINCT FROM NEW.data
       AND OLD.custom IS NOT DISTINCT FROM NEW.custom THEN
      RETURN NULL;
    END IF;
    ev := CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END;
    -- One saved write, one key: the event type is not part of the key,
    -- so this write can never fire again under the other type, here or
    -- through the explicit API door (same key built in the pure rules).
    key := 'register:' || NEW.entity_id::text || ':v' || NEW.version_no
           || ':' || NEW.version;
    SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = NEW.site_id;
    subj := jsonb_build_object(
        'record_id', NEW.id, 'entity_id', NEW.entity_id,
        'register_key', NEW.register_key, 'version_no', NEW.version_no,
        'version', NEW.version, 'site_id', NEW.site_id,
        'project_id', proj, 'region_id', NEW.region_id,
        'actor_id', public.app_actor(), 'occurrence_key', key,
        'event', ev,
        'label', 'Site Hub source ' || NEW.register_key || ' ' || ev,
        'link', '/sites?layout=hub',
        'actor', CASE WHEN NEW.origin ? 'automation'
                      THEN 'automation_flow:' || coalesce(NEW.origin -> 'automation' ->> 'flow_id', '')
                      WHEN NEW.origin ? 'link_rule' THEN 'link_rule'
                      WHEN NEW.origin ? 'wh_auto' THEN 'wh_auto' END,
        'correlation_id', coalesce(NEW.origin -> 'automation' ->> 'correlation_id',
                                   NEW.origin -> 'link_rule' ->> 'correlation_id'),
        'hop_depth', CASE WHEN NEW.origin = '{}'::jsonb THEN 0
                          ELSE coalesce((NEW.origin -> 'automation' ->> 'hop_depth')::int,
                                        (NEW.origin -> 'link_rule' ->> 'hop_depth')::int, 0) + 1 END);
    BEGIN
      res := public.automation_emit_event('register', ev, subj, key);
    EXCEPTION WHEN OTHERS THEN
      -- The emit failed, possibly before any outbox row existed. Record
      -- the failure in the existing outbox under the same dedupe key so
      -- the one drain retry delivers it exactly once. If even the
      -- record cannot be written, the helper re-raises: the source write
      -- rolls back with the error instead of silently losing its event.
      emit_err := SQLERRM;
      PERFORM public.site_hub_record_emit_failure('register', ev, subj, key, emit_err);
      RAISE WARNING 'site hub source event % recorded for retry: %', NEW.id, emit_err;
      RETURN NULL;
    END;
    -- Consumer failure with the outbox switch off: the intake dispatched
    -- synchronously, released the failed flow's claim and returned the
    -- errors with no outbox row behind them. Record them as a pending
    -- row under the same key so the failure stands in the run log and
    -- the one drain retry (once the outbox is on) delivers exactly
    -- once; flows that already fired keep their claims and do not
    -- re-fire. With the outbox on, the intake's own row already carries
    -- the failure and this result has no top-level errors.
    IF jsonb_typeof(res -> 'errors') = 'array'
       AND jsonb_array_length(res -> 'errors') > 0 THEN
      PERFORM public.site_hub_record_emit_failure(
        'register', ev, subj, key, (res -> 'errors')::text);
      RAISE WARNING 'site hub source event % consumer failure recorded for retry: %',
        NEW.id, res -> 'errors';
    END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.reg_lifecycle_event_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; proj uuid; subj jsonb; key text;
BEGIN
  -- LINK-05: emit regardless of the intake flag; guard bounds chains.
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN NULL; END IF;
  IF NOT public.automation_orchestration_enabled('event_intake') THEN RETURN NULL; END IF;
  ev := CASE
    WHEN NEW.state = 'voided' AND OLD.state IS DISTINCT FROM 'voided' THEN 'voided'
    WHEN NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved' THEN 'approved'
    WHEN NEW.state IN ('in_review', 'in_approval') AND OLD.state = 'entry' THEN 'submitted'
    WHEN NEW.state = 'entry' AND NEW.return_count > OLD.return_count THEN 'rejected'
    WHEN NEW.triage_state IS DISTINCT FROM OLD.triage_state THEN 'triaged'
    ELSE NULL END;
  IF ev IS NULL THEN RETURN NULL; END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = NEW.site_id;
  key := 'register:' || NEW.entity_id::text || ':v' || NEW.version_no || ':' || NEW.version || ':' || ev;
  subj := jsonb_build_object(
    'record_id', NEW.id, 'entity_id', NEW.entity_id, 'register_key', NEW.register_key,
    'record_type', NEW.record_type, 'state', NEW.state, 'from_state', OLD.state,
    'triage_state', NEW.triage_state, 'version_no', NEW.version_no, 'version', NEW.version,
    'site_id', NEW.site_id, 'project_id', proj, 'region_id', NEW.region_id,
    'actor_id', public.app_actor(), 'occurrence_key', key, 'event', ev,
    'actor', CASE WHEN NEW.origin ? 'automation'
                  THEN 'automation_flow:' || coalesce(NEW.origin -> 'automation' ->> 'flow_id', '')
                  WHEN NEW.origin ? 'link_rule' THEN 'link_rule'
                  WHEN NEW.origin ? 'wh_auto' THEN 'wh_auto' END,
    'correlation_id', coalesce(NEW.origin -> 'automation' ->> 'correlation_id',
                               NEW.origin -> 'link_rule' ->> 'correlation_id'),
    'hop_depth', CASE WHEN NEW.origin = '{}'::jsonb THEN 0
                      ELSE coalesce((NEW.origin -> 'automation' ->> 'hop_depth')::int,
                                    (NEW.origin -> 'link_rule' ->> 'hop_depth')::int, 0) + 1 END);
  BEGIN
    PERFORM public.automation_emit_event('register', ev, subj, key);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.site_hub_record_emit_failure('register', ev, subj, key, SQLERRM);
  END;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.reg_emit_change_row(p_op text, p_old public.register_records, p_new public.register_records)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev text; subj jsonb; dedupe text; prior text; proj uuid;
BEGIN
  IF public.app_is_seeding() THEN RETURN; END IF;
  -- LINK-05: no flag early-return and no swallowed emit failure.
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN; END IF;
  IF p_op = 'INSERT' THEN
    ev := 'created';
  ELSE
    IF p_old.data IS NOT DISTINCT FROM p_new.data AND p_old.state IS NOT DISTINCT FROM p_new.state
       AND p_old.record_type IS NOT DISTINCT FROM p_new.record_type
       AND p_old.site_id IS NOT DISTINCT FROM p_new.site_id THEN
      RETURN;
    END IF;
    ev := CASE WHEN p_new.state = 'approved' AND p_old.state IS DISTINCT FROM 'approved' THEN 'approved'
               WHEN p_new.state = 'voided' AND p_old.state IS DISTINCT FROM 'voided' THEN 'voided'
               ELSE 'updated' END;
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = p_new.site_id;
  subj := jsonb_build_object(
    'register_key', p_new.register_key, 'record_type', p_new.record_type,
    'record_id', p_new.entity_id::text, 'version_id', p_new.id::text,
    'version_no', p_new.version_no, 'version', p_new.version, 'state', p_new.state,
    'site_id', p_new.site_id::text, 'region_id', p_new.region_id,
    'project_id', proj::text, 'is_global', p_new.is_global);
  dedupe := 'register:' || p_new.register_key || ':' || p_new.entity_id::text || ':' || p_new.id::text
            || ':v' || p_new.version::text || ':' || ev || ':'
            || md5(coalesce(p_new.data::text, '') || '|' || p_new.state || '|' || coalesce(p_new.record_type, ''));
  subj := subj || jsonb_build_object('occurrence_key', dedupe,
    'actor', CASE WHEN p_new.origin ? 'automation'
                  THEN 'automation_flow:' || coalesce(p_new.origin -> 'automation' ->> 'flow_id', '')
                  WHEN p_new.origin ? 'link_rule' THEN 'link_rule'
                  WHEN p_new.origin ? 'wh_auto' THEN 'wh_auto' END,
    'correlation_id', coalesce(p_new.origin -> 'automation' ->> 'correlation_id',
                               p_new.origin -> 'link_rule' ->> 'correlation_id'),
    'hop_depth', CASE WHEN p_new.origin = '{}'::jsonb THEN 0
                      ELSE coalesce((p_new.origin -> 'automation' ->> 'hop_depth')::int,
                                    (p_new.origin -> 'link_rule' ->> 'hop_depth')::int, 0) + 1 END);
  prior := coalesce(current_setting('app.automation_emit', true), '');
  BEGIN
    PERFORM public.automation_emit_event('register', ev, subj, dedupe);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.site_hub_record_emit_failure('register', ev, subj, dedupe, SQLERRM);
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

CREATE OR REPLACE FUNCTION public.register_effect_enqueue_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE effect text; dedupe text; subj jsonb;
BEGIN
  -- ARC-19 caller check: only a signed actor, a named background job or a
  -- legacy session may queue automation; an unsigned write (seed/backfill)
  -- queues nothing and never blocks the approval itself.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RETURN NEW;
  END IF;
  IF NEW.state <> 'approved' OR NOT NEW.is_current THEN RETURN NEW; END IF;
  effect := public.register_effect_code(NEW.register_key, NEW.data);
  IF effect IS NULL THEN RETURN NEW; END IF;
  dedupe := 'register-effect:' || effect || ':' || NEW.entity_id::text
            || CASE WHEN effect = 'warranty_cwo'
                    THEN ':' || coalesce(nullif(btrim(NEW.data ->> 'claim_ref'), ''), 'claim') ELSE '' END;
  subj := jsonb_build_object('effect', effect, 'register_key', NEW.register_key,
                             'entity_id', NEW.entity_id, 'record_id', NEW.id,
                             'occurrence_key', dedupe);
  -- subject_key is NOT NULL since 4298 (defined order, head-of-line per
  -- subject): stamp it through the one canonical helper, as the intake
  -- door does, so register effects order per source record.
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (dedupe, 'register_effect', 'record_approved', subj,
          public.automation_event_subject_key(subj, dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  -- LINK-05: queue only; the bus job drains. Draining here set the
  -- intake flag for the rest of the approval transaction and lost
  -- every later register write's event.
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.automation_core_execute(
  p_rule uuid, p_period text, p_target text, p_record uuid, p_subject jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record; rec public.register_records%ROWTYPE; a jsonb; total int := 0; n int; new_id uuid;
  fields jsonb; k text; v jsonb; who uuid; to_st text; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  region int; lbl text; mod text; reg text; u record; d record; did uuid; lt record; pend record; h record;
BEGIN
  -- ARC-19 caller check: a writing definer door needs an actor or a
  -- named background job; sham_app alone is not a caller.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation door: an actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.automation_flows WHERE id = p_rule AND enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  region := coalesce(rec.region_id, nullif(subj ->> 'region_id', '')::int);
  lbl := coalesce(subj ->> 'label', p_target);
  mod := coalesce(subj ->> 'module_key', 'sites');
  reg := coalesce(rec.register_key, subj ->> 'register_key', '');
  IF rec.id IS NOT NULL THEN
    lbl := coalesce(public.reg_label(rec.id), lbl);
    SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd
     WHERE dd.register_key = rec.register_key;
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(r.actions) e LOOP
    n := 0; new_id := NULL;
    IF a ->> 'type' IN ('notify', 'escalate') THEN
      IF a ->> 'type' = 'notify'
         OR to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
         OR public.automation_orchestration_enabled('escalate') THEN
        n := public.automation_flow_notify(p_rule, p_period, p_target, region,
          jsonb_build_object('en', replace(coalesce(a ->> 'title_en', ''), '{{record}}', lbl),
                             'ar', replace(coalesce(a ->> 'title_ar', ''), '{{record}}', lbl)),
          jsonb_build_object('en', replace(coalesce(a ->> 'body_en', ''), '{{record}}', lbl),
                             'ar', replace(coalesce(a ->> 'body_ar', ''), '{{record}}', lbl)),
          coalesce(a ->> 'link', CASE WHEN rec.register_key IS NOT NULL
            THEN '/registers/' || rec.register_key ELSE '/admin/settings/alerts/automation-flows' END),
          coalesce(mod, 'sites'), a -> 'audience', rec.ball_in_court_user_id, subj, rec.register_key);
      END IF;
    ELSIF a ->> 'type' = 'email' THEN
      IF to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
         OR public.automation_orchestration_enabled('email') THEN
        FOR u IN SELECT * FROM public.automation_flow_recipients(
            a -> 'audience', region, rec.ball_in_court_user_id, subj, rec.register_key) LOOP
          PERFORM public.mail_send_to_user('automation_flow.action', u.user_id,
            '[PMIS] ' || regexp_replace(left(CASE WHEN u.locale = 'ar' THEN a ->> 'title_ar' ELSE a ->> 'title_en' END, 180), '[\r\n]+', ' ', 'g'),
            (CASE WHEN u.locale = 'ar' THEN a ->> 'body_ar' ELSE a ->> 'body_en' END)
              || E'\n\nAutomation rule ' || r.code || '.',
            'automationflow:' || p_rule::text || ':' || p_period || ':' || p_target || ':' || u.user_id::text, false);
          n := n + 1;
        END LOOP;
      END IF;
    ELSIF a ->> 'type' IN ('assign', 'transition', 'fill', 'create', 'comment', 'webhook')
          AND to_regprocedure('public.automation_orchestration_enabled(text)') IS NOT NULL
          AND NOT public.automation_orchestration_enabled(a ->> 'type') THEN
      n := 0; -- orchestration switch OFF: the action is skipped, as in the legacy loop
    ELSIF a ->> 'type' = 'assign' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
      who := public.automation_assign_resolve(a, rec.id);
      IF who IS NOT NULL THEN
        UPDATE public.register_records SET ball_in_court_user_id = who, updated_at = now()
         WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
      END IF;
    ELSIF a ->> 'type' = 'transition' AND rec.id IS NOT NULL THEN
      -- AUTO-20: through the submit/return door, never a direct state write,
      -- never approved. A refusal is logged, not swallowed.
      to_st := CASE WHEN a ->> 'to_state' = 'review' THEN 'in_review' ELSE a ->> 'to_state' END;
      IF to_st NOT IN ('entry', 'in_review') THEN
        RAISE EXCEPTION 'automation transition to % is refused (never approved)', coalesce(to_st, '(null)');
      END IF;
      BEGIN
        IF to_st = 'in_review' AND rec.state = 'entry' THEN
          PERFORM public.reg_transition_record(rec.id, rec.version, 'submit', 'automation rule ' || r.code, true);
          n := 1;
        ELSIF to_st = 'entry' AND rec.state = 'in_review' THEN
          PERFORM public.reg_transition_record(rec.id, rec.version, 'reject', 'automation rule ' || r.code, true);
          n := 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
        VALUES (p_rule, p_period, p_target, 'transition_refused', left(SQLERRM, 500))
        ON CONFLICT (rule_id, period_key, target, reason) DO UPDATE SET detail = EXCLUDED.detail;
        n := 0;
      END;
    ELSIF a ->> 'type' = 'fill' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
      v := public.automation_template_resolve(a -> 'value', rec.id, subj);
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(a ->> 'field', v),
             version = version + 1, updated_at = now()
       WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL
         AND EXISTS (SELECT 1 FROM public.register_fields f
                      WHERE f.register_key = rec.register_key AND f.code = a ->> 'field'
                        AND f.is_active AND NOT f.derived);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSIF a ->> 'type' = 'create' THEN
      -- AUTO-07: templated fields, declared link back to the source entity,
      -- idempotent per (flow, source entity, link field), owner = the entry
      -- holder of the target register/region, provenance in origin (LINK-02).
      fields := '{}'::jsonb;
      FOR k, v IN SELECT key, value FROM jsonb_each(coalesce(a -> 'fields', '{}'::jsonb)) LOOP
        fields := fields || jsonb_build_object(k, public.automation_template_resolve(v, rec.id, subj));
      END LOOP;
      IF (a ->> 'link_field') IS NOT NULL THEN
        IF rec.id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.register_links l
             WHERE l.register_key = a ->> 'register_key' AND l.field_code = a ->> 'link_field'
               AND l.target_register = rec.register_key) THEN
          RAISE EXCEPTION 'create link_field % is not a declared link from % to the source register %',
            a ->> 'link_field', a ->> 'register_key', coalesce(rec.register_key, '(none)');
        END IF;
        fields := fields || jsonb_build_object(a ->> 'link_field', rec.entity_id::text);
        IF EXISTS (SELECT 1 FROM public.register_records x
                    WHERE x.register_key = a ->> 'register_key' AND x.is_current
                      AND x.state <> 'voided' AND x.voided_at IS NULL
                      AND x.data ->> (a ->> 'link_field') = rec.entity_id::text
                      AND coalesce(x.origin -> 'automation' ->> 'flow_id', x.custom -> 'automation' ->> 'flow_id') = p_rule::text) THEN
          n := 0; -- idempotent: this flow already created the linked record
        ELSE
          n := -1;
        END IF;
      ELSE
        n := -1;
      END IF;
      IF n = -1 THEN
        IF NOT EXISTS (SELECT 1 FROM public.register_definitions dd
                        WHERE dd.register_key = a ->> 'register_key' AND dd.is_active) THEN
          RAISE EXCEPTION 'create register % is not an active register', a ->> 'register_key';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(fields) kk
                    WHERE NOT EXISTS (SELECT 1 FROM public.register_fields f
                                       WHERE f.register_key = a ->> 'register_key' AND f.code = kk
                                         AND f.is_active AND NOT f.derived)) THEN
          RAISE EXCEPTION 'create fields name a field % does not declare', a ->> 'register_key';
        END IF;
        SELECT e.user_id INTO who FROM public.reg_entry_holders(a ->> 'register_key', region) e
          JOIN public.users ux ON ux.id = e.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL
         ORDER BY e.user_id LIMIT 1;
        -- AUTO-07 tail (999607): through the one draft door (clean/merge,
        -- scope, levels, step, audit), never a bare insert. fa_new_draft
        -- does not exist on main (verified 2026-12-28 in 018/4297/99977);
        -- reg_save_record needs a signed-in entry holder, so the door
        -- follows the automation_flow_pm_draft cleaned path instead.
        new_id := public.automation_create_draft(
          a ->> 'register_key', nullif(a ->> 'record_type', ''),
          rec.site_id, coalesce(rec.region_id, region), fields,
          jsonb_build_object('automation', jsonb_build_object(
            'flow_id', p_rule::text, 'event_seq', p_period,
            'source_entity_id', rec.entity_id::text,
            'correlation_id', subj ->> 'correlation_id',
            'hop_depth', coalesce((subj ->> 'hop_depth')::int, 0))),
          r.created_by, who);
        n := 1;
      END IF;
    ELSIF a ->> 'type' = 'comment' AND rec.id IS NOT NULL AND rec.region_id IS NOT NULL THEN
      INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
      VALUES (rec.region_id, 'register_record', rec.entity_id, r.created_by, btrim(a ->> 'text'))
      RETURNING id INTO new_id;
      n := 1;
    ELSIF a ->> 'type' = 'webhook' AND public.outbound_enabled_now()
          AND to_regclass('public.outbound_deliveries') IS NOT NULL THEN
      FOR d IN SELECT * FROM public.outbound_destinations
                WHERE active AND archived_at IS NULL AND 'automation_flow' = ANY (events) LOOP
        INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
        VALUES (d.id, 'automation_flow', gen_random_uuid(),
          jsonb_build_object('event', 'automation_flow', 'rule_code', r.code, 'trigger', r.trigger,
                             'period', p_period, 'target', p_target, 'subject', subj, 'at', clock_timestamp()))
        RETURNING id INTO did;
        IF d.kind = 'email' THEN
          PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left('automation_flow: ' || r.code, 200),
            coalesce(lbl, r.code), 'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
          UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
        END IF;
        n := n + 1;
      END LOOP;
    ELSIF a ->> 'type' = 'link_proposal' AND rec.id IS NOT NULL THEN
      SELECT * INTO lt FROM public.link_triggers x WHERE x.id = (a ->> 'link_trigger_id')::uuid AND x.enabled;
      IF FOUND THEN
        SELECT * INTO pend FROM public.link_trigger_pending(lt.id) WHERE source_record = rec.id LIMIT 1;
        IF FOUND THEN
          INSERT INTO public.link_trigger_proposals
            (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
          VALUES (lt.id, pend.source_record, pend.target_entity, pend.target_record, pend.target_register,
                  lt.target_field, pend.before_value, pend.after_value)
          ON CONFLICT (trigger_id, source_record) DO NOTHING;
          IF FOUND THEN n := 1; END IF;
        END IF;
      END IF;
    END IF;
    -- pm_draft stays with the daily scan (automation_flow_pm_draft), as in
    -- the legacy fire loop, which never executed it on an event.
    IF n > 0 THEN
      total := total + n;
      IF to_regprocedure('public.log_audit_write(text,text,text,jsonb,jsonb,text)') IS NOT NULL THEN
        PERFORM public.log_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
          jsonb_build_object('type', a ->> 'type', 'period', p_period, 'target', p_target,
                             'created_record_id', new_id, 'core', true),
          left('automatic, rule ' || r.code, 2000));
      END IF;
      IF rec.id IS NOT NULL THEN SELECT * INTO rec FROM public.register_records WHERE id = rec.id; END IF;
    END IF;
  END LOOP;
  RETURN total;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'automation_emit_event(text,text,jsonb,text)',
      'automation_emit_dispatch(text,text,jsonb,text)',
      'automation_core_execute(uuid,text,text,uuid,jsonb)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['site_hub_source_event_trg()',
      'reg_lifecycle_event_trg()', 'register_effect_enqueue_trg()',
      'reg_emit_change_row(text,public.register_records,public.register_records)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;
