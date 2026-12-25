-- 999998 (item 29, the proven remainder): the tower switch governs the
-- synchronous database automation path too, not only the daily/hourly
-- TypeScript dispatch and derive_values (999901).
--
-- WHAT WAS OPEN. automation_emit_event / automation_emit_dispatch
-- (4297/4298, envelope-guarded in 99958, audit-guarded in 99965,
-- cross-register in 99977) and automation_outbox_drain (4298, dead-letter
-- in 99994) checked only the automation.orchestration switches. With the
-- tower master switch or the automation_flows engine switch off in
-- automation.control_tower, a database emit still fired flows
-- synchronously and the drain still fired queued events, while
-- resolveEngineConflicts suppressed the same engine everywhere else.
--
-- POLICY (the resolveEngineConflicts / engineDispatchPlan policy, in the
-- database): tower master off, automation_flows off, or tower settings
-- unreadable (automation_tower_cfg() raises on a malformed stored value)
-- suppresses the engine, fail-closed, audited, never fired. An absent
-- tower setting keeps the tower defaults (enabled), exactly as 999901 and
-- parseEngineConflictSettings. Events are not lost: with event_intake on,
-- automation_emit_event queues the occurrence pending in the one Outbox
-- even when the outbox switch is off (the synchronous path), the drain
-- leaves every queued row pending and untouched (attempts unchanged,
-- never done, never dead, no dead-letter auto-replay) while suppressed,
-- and a switch flipped mid-drain leaves the row being examined pending.
-- Re-enabling the tower plus the orchestration outbox switch drains the
-- pending rows in the defined seq order; pending rows stay visible in
-- automation_event_bus_json. With event_intake off the intake stays off
-- exactly as before (queues nothing, fires nothing). A direct
-- automation_emit_dispatch call is the firing door, not the intake: it
-- returns 'suppressed', audited once per occurrence, and queues nothing
-- (the drain calls it, so queueing there would duplicate the row).
--
-- HOW. One gate helper, automation_tower_flows_gate(), then the three
-- doors are patched in place on their stored text (the 99965/99977/9998
-- pattern; never rebuilt from an old copy, so the 99958 envelope, the
-- 99965 audit guard, the 999671 echo-depth counter, the 99977
-- cross-register match and the 99994 dead-letter behaviour all
-- survive). Anchors are exact; a missing anchor
-- fails the migration loudly instead of silently skipping the gate.
-- Signatures, owners and grants of the patched doors are unchanged.
--
-- NUMBER. 999998 sorts lexicographically after 99998 and before
-- 99999/9999_site_health_card, hence after the final bodies it patches
-- (99958 emit, 99965/99977 dispatch, 999671 emit echo depth,
-- 999901 tower cfg, 99994 drain).
-- Verified free 2026-12-25 on main 5e329e866c26 (tree + registry), on
-- this carrier at a6140158e46d, and in the file lists of the open
-- carriers checked (#4404-#4429, #4330, #4319, #4303, #4272, #4268,
-- #4267; 999991 in #4272 and 999946/999947 in #4422/#4420 are other
-- numbers). Registry rows for 999901 and 999998 are added with this
-- migration in the same carrier.
-- Mirror: db/sql/999998_automation_tower_emit_gate.sql (byte-identical).

-- (1) The one gate: allowed only while the tower master and the
-- automation_flows engine are on and the tower settings are readable.
CREATE OR REPLACE FUNCTION public.automation_tower_flows_gate() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  BEGIN
    cfg := public.automation_tower_cfg();
  EXCEPTION WHEN OTHERS THEN
    -- Fail-closed, as enginePlan in jobs.service: unreadable tower
    -- settings suppress the engine instead of running one an admin
    -- may have switched off.
    RETURN jsonb_build_object('allowed', false, 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', 'tower_settings_unreadable');
  END;
  IF coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    RETURN jsonb_build_object('allowed', false, 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', 'tower_master_disabled');
  END IF;
  IF coalesce((cfg -> 'engines' -> 'automation_flows' ->> 'enabled')::boolean, true) IS NOT TRUE THEN
    RETURN jsonb_build_object('allowed', false, 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', 'automation_flows_disabled');
  END IF;
  RETURN jsonb_build_object('allowed', true, 'suppressed', false,
    'engine', 'automation_flows', 'decision', 'accepted', 'reason', NULL);
END $$;

-- (2) automation_emit_dispatch: the firing door checks the tower gate
-- after the orchestration event_intake switch and before any flow fires.
DO $tower_dispatch_patch$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_emit_dispatch(text,text,jsonb,text)'::regprocedure);
  IF position('automation_tower_flows_gate' IN def) = 0 THEN
    IF position($a1$errs jsonb := '[]'::jsonb;$a1$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_dispatch: tower gate declare anchor was not found';
    END IF;
    def := replace(def, $a1$errs jsonb := '[]'::jsonb;$a1$,
      $r1$errs jsonb := '[]'::jsonb; tower_gate jsonb;$r1$);
    IF position($a2$  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN jsonb_build_object('status', 'off', 'source', p_source, 'event', p_event, 'flows', 0, 'fired', 0, 'actions', 0);
  END IF;$a2$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_dispatch: tower gate anchor was not found';
    END IF;
    def := replace(def, $a2$  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN jsonb_build_object('status', 'off', 'source', p_source, 'event', p_event, 'flows', 0, 'fired', 0, 'actions', 0);
  END IF;$a2$,
      $r2$  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN jsonb_build_object('status', 'off', 'source', p_source, 'event', p_event, 'flows', 0, 'fired', 0, 'actions', 0);
  END IF;
  -- Item 29 (999998): the tower master / automation_flows switch governs
  -- this firing door too, fail-closed on unreadable tower settings.
  tower_gate := public.automation_tower_flows_gate();
  IF coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE THEN
    IF NOT EXISTS (SELECT 1 FROM public.audit_log al
                    WHERE al.action = 'automation_event_suppressed'
                      AND al.after ->> 'occurrence' = 'event:' || coalesce(nullif(btrim(subj ->> 'occurrence_key'), ''), btrim(p_dedupe))) THEN
      PERFORM public.log_audit_write('automation_event_suppressed', 'automation_flow', NULL, NULL,
        jsonb_build_object('source', p_source, 'event', p_event,
          'occurrence', 'event:' || coalesce(nullif(btrim(subj ->> 'occurrence_key'), ''), btrim(p_dedupe)),
          'dedupe_key', btrim(p_dedupe), 'engine', 'automation_flows',
          'decision', 'suppressed', 'reason', tower_gate ->> 'reason'),
        'engine settings suppressed automation dispatch');
    END IF;
    RETURN jsonb_build_object('status', 'suppressed', 'suppressed', true,
      'source', p_source, 'event', p_event, 'engine', 'automation_flows',
      'decision', 'suppressed', 'reason', tower_gate ->> 'reason',
      'flows', 0, 'fired', 0, 'actions', 0, 'errors', '[]'::jsonb);
  END IF;$r2$);
    IF position('automation_tower_flows_gate' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_dispatch: tower gate patch did not land';
    END IF;
    EXECUTE def;
  END IF;
END $tower_dispatch_patch$;

-- (3) automation_emit_event: the intake door queues the occurrence
-- pending while the tower gate suppresses automation_flows, so a
-- suppressed event is neither fired nor lost. The synchronous dispatch
-- path is taken only while the gate allows the engine.
DO $tower_emit_patch$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_emit_event(text,text,jsonb,text)'::regprocedure);
  IF position('automation_tower_flows_gate' IN def) = 0 THEN
    IF position($a1$guard jsonb; actor text;$a1$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_event: tower gate declare anchor was not found';
    END IF;
    def := replace(def, $a1$guard jsonb; actor text;$a1$,
      $r1$guard jsonb; actor text; tower_gate jsonb;$r1$);
    IF position($a2$  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN public.automation_emit_dispatch(p_source, p_event, subj, p_dedupe)
      || jsonb_build_object('guard', guard);
  END IF;$a2$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_event: tower gate anchor was not found';
    END IF;
    def := replace(def, $a2$  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN public.automation_emit_dispatch(p_source, p_event, subj, p_dedupe)
      || jsonb_build_object('guard', guard);
  END IF;$a2$,
      $r2$  -- Item 29 (999998): the tower master / automation_flows switch
  -- governs the intake too, fail-closed on unreadable tower settings.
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
  -- Outbox on, or tower suppressed: fall through and queue the
  -- occurrence pending below. While suppressed the drain fires
  -- nothing, so the event stays pending until the tower and the
  -- orchestration outbox switch allow it to drain in seq order.$r2$);
    IF position($a3$  PERFORM set_config('app.automation_emit_depth', (coalesce(nullif(current_setting('app.automation_emit_depth', true), ''), '0')::int + 1)::text, true); PERFORM set_config('app.automation_emit', '1', true);
  drain := public.automation_outbox_drain();
  RETURN jsonb_build_object('status', CASE WHEN inserted THEN 'queued' ELSE 'duplicate' END,
    'source', p_source, 'event', p_event, 'dedupe_key', key, 'seq', v_seq,
    'subject_key', public.automation_event_subject_key(subj, key), 'outbox', drain, 'guard', guard);$a3$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_event: tower gate return anchor was not found';
    END IF;
    def := replace(def, $a3$  PERFORM set_config('app.automation_emit_depth', (coalesce(nullif(current_setting('app.automation_emit_depth', true), ''), '0')::int + 1)::text, true); PERFORM set_config('app.automation_emit', '1', true);
  drain := public.automation_outbox_drain();
  RETURN jsonb_build_object('status', CASE WHEN inserted THEN 'queued' ELSE 'duplicate' END,
    'source', p_source, 'event', p_event, 'dedupe_key', key, 'seq', v_seq,
    'subject_key', public.automation_event_subject_key(subj, key), 'outbox', drain, 'guard', guard);$a3$,
      $r3$  IF coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE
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
  PERFORM set_config('app.automation_emit_depth', (coalesce(nullif(current_setting('app.automation_emit_depth', true), ''), '0')::int + 1)::text, true); PERFORM set_config('app.automation_emit', '1', true);
  drain := public.automation_outbox_drain();
  RETURN jsonb_build_object('status', CASE WHEN inserted THEN 'queued' ELSE 'duplicate' END,
    'source', p_source, 'event', p_event, 'dedupe_key', key, 'seq', v_seq,
    'subject_key', public.automation_event_subject_key(subj, key), 'outbox', drain, 'guard', guard,
    'suppressed', coalesce((tower_gate ->> 'suppressed')::boolean, false),
    'tower_gate', tower_gate);$r3$);
    IF position('automation_tower_flows_gate' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_event: tower gate patch did not land';
    END IF;
    EXECUTE def;
  END IF;
END $tower_emit_patch$;

-- (4) automation_outbox_drain: while the tower gate suppresses
-- automation_flows the drain fires nothing, replays no dead letter and
-- leaves every queued row pending and untouched. A switch flipped
-- mid-drain (dispatch answers 'suppressed'/'off') leaves the row being
-- examined pending, attempts unchanged, never done and never dead.
DO $tower_drain_patch$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_outbox_drain(integer)'::regprocedure);
  IF position('automation_tower_flows_gate' IN def) = 0 THEN
    IF position($a1$o public.automation_event_outbox; res jsonb; d record;$a1$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: tower gate declare anchor was not found';
    END IF;
    def := replace(def, $a1$o public.automation_event_outbox; res jsonb; d record;$a1$,
      $r1$o public.automation_event_outbox; res jsonb; d record; tower_gate jsonb;$r1$);
    IF position($a2$  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status', 'off', 'seen', 0, 'done', 0, 'retry', 0, 'dead', 0, 'blocked', 0, 'auto_replayed', 0);
  END IF;$a2$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: tower gate anchor was not found';
    END IF;
    def := replace(def, $a2$  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status', 'off', 'seen', 0, 'done', 0, 'retry', 0, 'dead', 0, 'blocked', 0, 'auto_replayed', 0);
  END IF;$a2$,
      $r2$  -- Item 29 (999998): the tower master / automation_flows switch
  -- governs the drain too, fail-closed on unreadable tower settings.
  -- Suppressed: nothing fires, no dead letter auto-replays and every
  -- queued row stays pending and untouched. The suppression audit is
  -- throttled to once per reason per 10 minutes (the derive pattern),
  -- so an hourly tick does not flood the audit log.
  tower_gate := public.automation_tower_flows_gate();
  IF coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE THEN
    IF NOT EXISTS (SELECT 1 FROM public.audit_log al
                    WHERE al.action = 'automation_event_bus_suppressed'
                      AND al.after ->> 'reason' = tower_gate ->> 'reason'
                      AND al.at > now() - interval '10 minutes') THEN
      PERFORM public.log_audit_write('automation_event_bus_suppressed', 'automation_event', NULL, NULL,
        jsonb_build_object('engine', 'automation_flows', 'decision', 'suppressed',
          'reason', tower_gate ->> 'reason',
          'pending', (SELECT count(*) FROM public.automation_event_outbox WHERE status = 'pending')),
        'engine settings suppressed automation event bus drain');
    END IF;
    RETURN jsonb_build_object('status', 'suppressed', 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed',
      'reason', tower_gate ->> 'reason',
      'seen', 0, 'done', 0, 'retry', 0, 'dead', 0,
      'blocked', (SELECT count(*) FROM public.automation_event_outbox WHERE status = 'pending'),
      'pending', (SELECT count(*) FROM public.automation_event_outbox WHERE status = 'pending'),
      'auto_replayed', 0);
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status', 'off', 'seen', 0, 'done', 0, 'retry', 0, 'dead', 0, 'blocked', 0, 'auto_replayed', 0);
  END IF;$r2$);
    IF position($a3$    res := public.automation_emit_dispatch(o.source, o.event, o.subject, o.dedupe_key);
    IF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0 THEN$a3$ IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: tower gate loop anchor was not found';
    END IF;
    def := replace(def, $a3$    res := public.automation_emit_dispatch(o.source, o.event, o.subject, o.dedupe_key);
    IF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0 THEN$a3$,
      $r3$    res := public.automation_emit_dispatch(o.source, o.event, o.subject, o.dedupe_key);
    IF res ->> 'status' IN ('suppressed', 'off') THEN
      -- A switch flipped mid-drain: leave this row pending untouched
      -- (attempts unchanged, never done, never dead) and stop here.
      RETURN jsonb_build_object('status', res ->> 'status',
        'suppressed', res ->> 'status' = 'suppressed',
        'engine', 'automation_flows', 'decision', 'suppressed',
        'reason', res ->> 'reason',
        'seen', seen, 'done', done_n, 'retry', retry_n, 'dead', dead_n,
        'blocked', (SELECT count(*) FROM public.automation_event_outbox WHERE status = 'pending'),
        'pending', (SELECT count(*) FROM public.automation_event_outbox WHERE status = 'pending'),
        'auto_replayed', auto_n);
    END IF;
    IF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0 THEN$r3$);
    IF position('automation_tower_flows_gate' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: tower gate patch did not land';
    END IF;
    EXECUTE def;
  END IF;
END $tower_drain_patch$;

-- (5) Gate helper ownership and grants, restated as in 999901/4298: the
-- definer owns it, PUBLIC has nothing, the definer and the app role may
-- read the gate (switch state only, no record data). The patched doors
-- keep their existing owners and grants.
DO $$
DECLARE definer_role text; app_role text;
BEGIN
  SELECT rolname INTO definer_role FROM pg_roles WHERE rolname IN ('sham_definer', 'pmis_definer') ORDER BY rolname LIMIT 1;
  SELECT rolname INTO app_role FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app') ORDER BY rolname LIMIT 1;
  IF definer_role IS NOT NULL THEN
    EXECUTE format('ALTER FUNCTION public.automation_tower_flows_gate() OWNER TO %I', definer_role);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.automation_tower_flows_gate() TO %I', definer_role);
  END IF;
  REVOKE ALL ON FUNCTION public.automation_tower_flows_gate() FROM PUBLIC;
  IF app_role IS NOT NULL THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.automation_tower_flows_gate() TO %I', app_role);
  END IF;
END $$;
