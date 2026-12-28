-- 999631 INT-03: automation drain must never consume other workers' deliveries.
-- consumer column + writer trigger (covers every writer, incl. open carriers) + drain filter.
ALTER TABLE IF EXISTS public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS consumer text NOT NULL DEFAULT 'automation';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='automation_event_outbox' AND c.relkind IN ('r','p')) THEN
    CREATE INDEX IF NOT EXISTS automation_event_outbox_consumer_idx
      ON public.automation_event_outbox (consumer, status, available_at);
    UPDATE public.automation_event_outbox SET consumer = CASE
      WHEN source IN ('scan_connector') THEN 'scan_connector'
      WHEN source IN ('esign') THEN 'esign'
      WHEN source IN ('connector','google_meet') AND event LIKE '%connector_retry%' THEN 'connector_retry'
      WHEN source IN ('integration','erp') THEN 'integration'
      WHEN source LIKE 'otel%' THEN 'otel'
      WHEN source LIKE 'intfw%' THEN 'intfw'
      WHEN source LIKE 'itsm%' THEN 'itsm'
      ELSE consumer END
    WHERE status='pending';
    -- remove the infinity workaround: non-automation rows become claimable by their own worker
    UPDATE public.automation_event_outbox SET available_at = now()
     WHERE status='pending' AND consumer <> 'automation' AND available_at = 'infinity'::timestamptz;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.automation_outbox_consumer_of(p_source text, p_event text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN p_source='scan_connector' THEN 'scan_connector'
    WHEN p_source='esign' THEN 'esign'
    WHEN p_event LIKE '%connector_retry%' THEN 'connector_retry'
    WHEN p_source IN ('integration','erp') THEN 'integration'
    WHEN p_source LIKE 'otel%' THEN 'otel'
    WHEN p_source LIKE 'intfw%' THEN 'intfw'
    WHEN p_source LIKE 'itsm%' THEN 'itsm'
    ELSE 'automation' END
$$;
CREATE OR REPLACE FUNCTION public.automation_outbox_set_consumer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.consumer IS NULL OR NEW.consumer='automation' THEN
    NEW.consumer := public.automation_outbox_consumer_of(NEW.source, NEW.event);
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='automation_event_outbox' AND c.relkind IN ('r','p')) THEN
    DROP TRIGGER IF EXISTS automation_outbox_consumer_trg ON public.automation_event_outbox;
    CREATE TRIGGER automation_outbox_consumer_trg BEFORE INSERT ON public.automation_event_outbox
      FOR EACH ROW EXECUTE FUNCTION public.automation_outbox_set_consumer();
  END IF;
END $$;
-- Alert surface: due pending rows whose consumer has no running worker (job_registry inactive/absent).
CREATE OR REPLACE FUNCTION public.outbox_consumer_alerts() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('consumer', consumer, 'due', due)), '[]'::jsonb) FROM (
    SELECT o.consumer, count(*) AS due FROM public.automation_event_outbox o
    WHERE o.status='pending' AND o.available_at <= now() AND o.consumer <> 'automation'
      AND NOT EXISTS (SELECT 1 FROM public.job_registry j
                      WHERE j.code = o.consumer AND coalesce(j.is_active, true))
    GROUP BY o.consumer) s
$$;

-- Drain redefined whole (99994 body + 999998 tower gate) with consumer='automation' filters.
CREATE OR REPLACE FUNCTION automation_outbox_drain(p_limit integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; lim int; max_att int; retry_min int;
  o public.automation_event_outbox; res jsonb; d record; tower_gate jsonb;
  seen int := 0; done_n int := 0; retry_n int := 0; dead_n int := 0; blocked_n int := 0; auto_n int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_event_bus'
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job, the event intake or a System Admin required', 'automation_outbox_drain' USING ERRCODE = 'insufficient_privilege';
  END IF;
  tower_gate := public.automation_tower_flows_gate();
  IF coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'suppressed', 'suppressed', true,
      'engine', 'automation_flows', 'decision', 'suppressed', 'reason', tower_gate ->> 'reason',
      'seen', 0, 'done', 0, 'retry', 0, 'dead', 0,
      'blocked', (SELECT count(*) FROM public.automation_event_outbox WHERE status='pending' AND consumer='automation'),
      'pending', (SELECT count(*) FROM public.automation_event_outbox WHERE status='pending' AND consumer='automation'),
      'auto_replayed', 0);
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status', 'off', 'seen', 0, 'done', 0, 'retry', 0, 'dead', 0, 'blocked', 0, 'auto_replayed', 0);
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'automation.orchestration';
  lim := least(greatest(coalesce(p_limit, (cfg ->> 'outbox_batch')::int, 100), 1), 500);
  max_att := least(greatest(coalesce((cfg ->> 'outbox_max_attempts')::int, 5), 1), 20);
  retry_min := least(greatest(coalesce((cfg ->> 'outbox_retry_minutes')::int, 15), 1), 1440);
  IF coalesce((cfg ->> 'outbox_dead_letter_auto')::boolean, false) THEN
    FOR d IN
      SELECT x.id, x.seq, x.source, x.event FROM public.automation_event_outbox x
      WHERE x.status = 'dead' AND x.consumer = 'automation'
        AND x.replays < least(greatest(coalesce((cfg ->> 'outbox_dead_letter_max_replays')::int, 3), 0), 10)
        AND coalesce(x.dead_at, x.processed_at, x.created_at)
            < now() - make_interval(mins => least(greatest(coalesce((cfg ->> 'outbox_dead_letter_delay_minutes')::int, 60), 1), 10080))
      ORDER BY x.seq LIMIT 100 FOR UPDATE SKIP LOCKED
    LOOP
      UPDATE public.automation_event_outbox
         SET status = 'pending', attempts = 0, replays = replays + 1, available_at = now(),
             processed_at = NULL, dead_at = NULL, updated_at = now()
       WHERE id = d.id;
      PERFORM public.ext_audit('automation_event_auto_replay', 'automation_event', d.seq::text, NULL,
        jsonb_build_object('seq', d.seq, 'source', d.source, 'event', d.event),
        'automatic dead-letter replay');
      auto_n := auto_n + 1;
    END LOOP;
    IF auto_n > 0 THEN
      PERFORM public.integration_resilience_alert('Automation dead letters auto-replayed',
        auto_n || ' dead event(s) were re-queued automatically.', '/settings/automation');
    END IF;
  END IF;
  LOOP
    EXIT WHEN seen >= lim;
    SELECT x.* INTO o FROM public.automation_event_outbox x
     WHERE x.status = 'pending' AND x.consumer = 'automation' AND x.available_at <= now()
       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e
                        WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq)
     ORDER BY x.seq LIMIT 1 FOR UPDATE SKIP LOCKED;
    EXIT WHEN NOT FOUND;
    seen := seen + 1;
    res := public.automation_emit_dispatch(o.source, o.event, o.subject, o.dedupe_key);
    IF res ->> 'status' IN ('suppressed', 'off') THEN
      RETURN jsonb_build_object('status', res ->> 'status', 'suppressed', res ->> 'status' = 'suppressed',
        'engine', 'automation_flows', 'decision', 'suppressed', 'reason', res ->> 'reason',
        'seen', seen, 'done', done_n, 'retry', retry_n, 'dead', dead_n,
        'blocked', (SELECT count(*) FROM public.automation_event_outbox WHERE status='pending' AND consumer='automation'),
        'pending', (SELECT count(*) FROM public.automation_event_outbox WHERE status='pending' AND consumer='automation'),
        'auto_replayed', auto_n);
    END IF;
    IF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0 THEN
      UPDATE public.automation_event_outbox SET status = 'done', attempts = attempts + 1,
        result = res, last_error = NULL, dead_at = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      done_n := done_n + 1;
    ELSIF o.attempts + 1 >= max_att THEN
      UPDATE public.automation_event_outbox SET status = 'dead', attempts = attempts + 1,
        result = res, last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        dead_at = now(), processed_at = now(), updated_at = now() WHERE id = o.id;
      PERFORM public.ext_audit('automation_event_dead', 'automation_event', o.seq::text, NULL,
        jsonb_build_object('seq', o.seq, 'source', o.source, 'event', o.event,
          'error', left(res -> 'errors' -> 0 ->> 'error', 500)), 'dead letter');
      PERFORM public.integration_resilience_alert('Automation event dead-lettered',
        'Event #' || o.seq || ' (' || o.source || '/' || o.event || ') exhausted its attempts: '
          || coalesce(left(res -> 'errors' -> 0 ->> 'error', 300), 'unknown')
          || '. Automatic replay follows the orchestration dead-letter settings.', '/settings/automation');
      dead_n := dead_n + 1;
    ELSE
      UPDATE public.automation_event_outbox SET attempts = attempts + 1, result = res,
        last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        available_at = now() + make_interval(mins => retry_min), updated_at = now() WHERE id = o.id;
      retry_n := retry_n + 1;
    END IF;
  END LOOP;
  SELECT count(*) INTO blocked_n FROM public.automation_event_outbox x
   WHERE x.status = 'pending' AND x.consumer = 'automation' AND x.available_at <= now()
     AND EXISTS (SELECT 1 FROM public.automation_event_outbox e
                  WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq);
  RETURN jsonb_build_object('status', 'ok', 'seen', seen, 'done', done_n, 'retry', retry_n,
    'dead', dead_n, 'blocked', blocked_n, 'auto_replayed', auto_n);
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['outbox_consumer_alerts()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
