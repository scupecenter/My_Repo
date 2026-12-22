-- 4298_automation_event_bus_order (architecture audit item 17, 2026-12-21):
-- the ONE automation event bus, completed over the 4297 transactional outbox.
-- 4297 already owns the single intake door (automation_emit_event), the
-- canonical layer-free dedupe key, retry with backoff and dead-lettering.
-- This migration adds what was missing, and nothing parallel:
--   * DEFINED ORDER: every queued occurrence takes a monotonic `seq`
--     (identity) and a canonical `subject_key` (record/decision/demand/
--     project/subject/target, else the dedupe key). The drain processes
--     rows in seq order and never lets a later event for the same subject
--     overtake an earlier pending one (head-of-line per subject). A row
--     that exhausts its attempts dead-letters visibly and only then stops
--     blocking its subject; the dead row stays for the admin replay door.
--   * VISIBLE FAILURE: automation_event_bus_json() (System Admin) returns
--     pending/done/dead counts, the oldest pending age, the blocked count
--     and the bounded dead-letter list with last_error. Nothing fails
--     silently: dispatch errors already land in result/last_error (4297).
--   * REPLAY: admin_automation_event_replay(seq, reason) re-queues ONE
--     dead row (attempts reset, due now), audited, idempotent (a row that
--     is not dead is reported, never duplicated). Replay is refused while
--     the bus is switched off, so disable is effective everywhere.
--   * EFFECTIVE DISABLE: with automation.orchestration master/event_intake
--     off, emit queues nothing and fires nothing (4297 dispatch 'off');
--     with outbox off the intake stays synchronous (4297). The hourly
--     drain tick is the job_registry code automation_event_bus, seeded
--     OFF (activation lock): an admin enables the tick AND the existing
--     orchestration switches (master + event_intake + outbox, all OFF by
--     default, complete settings on Settings > Automation) — activation
--     only, no code after. Batch/max-attempts/retry-minutes stay the
--     existing admin settings; ordering is not a setting, it is the bus
--     contract.
-- Mirror: db/sql/4298_automation_event_bus_order.sql (byte-identical).

CREATE OR REPLACE FUNCTION public.automation_event_subject_key(p_subject jsonb, p_dedupe text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT left(coalesce(
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'record_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'decision_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'demand_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'project_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'subject_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'target'), ''),
    nullif(btrim(coalesce(p_dedupe, '')), ''),
    'unknown'), 240)
$$;

ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN IF NOT EXISTS subject_key text;

UPDATE public.automation_event_outbox
   SET subject_key = public.automation_event_subject_key(subject, dedupe_key)
 WHERE subject_key IS NULL;

ALTER TABLE public.automation_event_outbox
  ALTER COLUMN subject_key SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'automation_event_outbox_subject_key_check') THEN
    ALTER TABLE public.automation_event_outbox
      ADD CONSTRAINT automation_event_outbox_subject_key_check
      CHECK (char_length(btrim(subject_key)) BETWEEN 1 AND 240);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS automation_event_outbox_seq ON public.automation_event_outbox (seq);
CREATE INDEX IF NOT EXISTS automation_event_outbox_subject_order
  ON public.automation_event_outbox (subject_key, seq) WHERE status = 'pending';

-- THE INTAKE door, same signature and contract as 4297, now stamping the
-- ordering subject and returning the assigned seq (or the existing row's
-- seq on a duplicate occurrence, so a repeat emit is provably one event).
CREATE OR REPLACE FUNCTION automation_emit_event(p_source text, p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  subj jsonb := coalesce(p_subject, '{}'::jsonb); key text; v_seq bigint; inserted boolean; drain jsonb;
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN public.automation_emit_dispatch(p_source, p_event, p_subject, p_dedupe);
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
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (key, p_source, p_event, subj, public.automation_event_subject_key(subj, key))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING seq INTO v_seq;
  inserted := v_seq IS NOT NULL;
  IF NOT inserted THEN
    SELECT seq INTO v_seq FROM public.automation_event_outbox WHERE dedupe_key = key;
  END IF;
  PERFORM set_config('app.automation_emit', '1', true);
  drain := public.automation_outbox_drain();
  RETURN jsonb_build_object('status', CASE WHEN inserted THEN 'queued' ELSE 'duplicate' END,
    'source', p_source, 'event', p_event, 'dedupe_key', key, 'seq', v_seq,
    'subject_key', public.automation_event_subject_key(subj, key), 'outbox', drain);
END $$;

-- Drain due outbox rows in DEFINED order: seq ascending, head-of-line per
-- subject (a due row waits while an earlier pending row for the same
-- subject exists, due or backing off). Failures back off by the admin
-- retry setting and dead-letter after the admin max attempts (4297
-- settings); a dead row no longer blocks its subject. Returns counts
-- including `blocked` (due rows held by ordering) so a stall is visible.
-- OFF (master/event_intake/outbox) drains nothing and loses nothing.
CREATE OR REPLACE FUNCTION automation_outbox_drain(p_limit integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; lim int; max_att int; retry_min int;
  o public.automation_event_outbox; res jsonb;
  seen int := 0; done_n int := 0; retry_n int := 0; dead_n int := 0; blocked_n int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_event_bus'
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job, the event intake or a System Admin required', 'automation_outbox_drain' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status', 'off', 'seen', 0, 'done', 0, 'retry', 0, 'dead', 0, 'blocked', 0);
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'automation.orchestration';
  lim := least(greatest(coalesce(p_limit, (cfg ->> 'outbox_batch')::int, 100), 1), 500);
  max_att := least(greatest(coalesce((cfg ->> 'outbox_max_attempts')::int, 5), 1), 20);
  retry_min := least(greatest(coalesce((cfg ->> 'outbox_retry_minutes')::int, 15), 1), 1440);
  LOOP
    EXIT WHEN seen >= lim;
    SELECT x.* INTO o FROM public.automation_event_outbox x
     WHERE x.status = 'pending' AND x.available_at <= now()
       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e
                        WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq)
     ORDER BY x.seq LIMIT 1 FOR UPDATE SKIP LOCKED;
    EXIT WHEN NOT FOUND;
    seen := seen + 1;
    res := public.automation_emit_dispatch(o.source, o.event, o.subject, o.dedupe_key);
    IF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0 THEN
      UPDATE public.automation_event_outbox SET status = 'done', attempts = attempts + 1,
        result = res, last_error = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      done_n := done_n + 1;
    ELSIF o.attempts + 1 >= max_att THEN
      UPDATE public.automation_event_outbox SET status = 'dead', attempts = attempts + 1,
        result = res, last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        processed_at = now(), updated_at = now() WHERE id = o.id;
      dead_n := dead_n + 1;
    ELSE
      UPDATE public.automation_event_outbox SET attempts = attempts + 1, result = res,
        last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        available_at = now() + make_interval(mins => retry_min), updated_at = now() WHERE id = o.id;
      retry_n := retry_n + 1;
    END IF;
  END LOOP;
  SELECT count(*) INTO blocked_n FROM public.automation_event_outbox x
   WHERE x.status = 'pending' AND x.available_at <= now()
     AND EXISTS (SELECT 1 FROM public.automation_event_outbox e
                  WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq);
  RETURN jsonb_build_object('status', 'ok', 'seen', seen, 'done', done_n, 'retry', retry_n,
    'dead', dead_n, 'blocked', blocked_n);
END $$;

-- Visible failure + health (System Admin): counts, oldest pending, blocked
-- by ordering, and the bounded dead-letter list. Reads only; the subject
-- payload itself is never returned (ids and errors only, no record data).
CREATE OR REPLACE FUNCTION automation_event_bus_json(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin sees the automation event bus.'));
  END IF;
  RETURN jsonb_build_object(
    'ordering', 'seq per subject_key, head-of-line',
    'enabled', public.automation_orchestration_enabled('event_intake'),
    'outbox', public.automation_orchestration_enabled('outbox'),
    'counts', (SELECT jsonb_build_object(
        'pending', count(*) FILTER (WHERE status = 'pending'),
        'done', count(*) FILTER (WHERE status = 'done'),
        'dead', count(*) FILTER (WHERE status = 'dead'))
      FROM public.automation_event_outbox),
    'blocked', (SELECT count(*) FROM public.automation_event_outbox x
       WHERE x.status = 'pending' AND x.available_at <= now()
         AND EXISTS (SELECT 1 FROM public.automation_event_outbox e
                      WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq)),
    'oldest_pending_at', (SELECT min(created_at) FROM public.automation_event_outbox WHERE status = 'pending'),
    'dead_letters', coalesce((SELECT jsonb_agg(d ORDER BY d.seq) FROM (
        SELECT seq, source, event, subject_key, attempts, last_error, created_at, processed_at
          FROM public.automation_event_outbox WHERE status = 'dead'
         ORDER BY seq DESC LIMIT lim) d), '[]'::jsonb));
END $$;

-- Replay ONE dead letter (System Admin, reason, audited): dead -> pending,
-- attempts reset, due now, same seq and dedupe key, so ordering and
-- idempotency are preserved and a repeat replay changes nothing. Refused
-- while the bus is off: disable is effective, replay never bypasses it.
CREATE OR REPLACE FUNCTION admin_automation_event_replay(p_seq bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.automation_event_outbox;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin replays automation events.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status', 'off', 'seq', p_seq);
  END IF;
  SELECT * INTO o FROM public.automation_event_outbox WHERE seq = p_seq FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found', 'seq', p_seq); END IF;
  IF o.status <> 'dead' THEN
    RETURN jsonb_build_object('status', 'not_dead', 'seq', p_seq, 'current_status', o.status);
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'pending', attempts = 0, available_at = now(), processed_at = NULL, updated_at = now()
   WHERE id = o.id;
  PERFORM public.log_audit_write('automation_event_replay', 'automation_event', o.seq::text, NULL,
    jsonb_build_object('seq', o.seq, 'source', o.source, 'event', o.event, 'subject_key', o.subject_key),
    btrim(p_reason));
  RETURN jsonb_build_object('status', 'replayed', 'seq', o.seq, 'source', o.source, 'event', o.event);
END $$;

-- The hourly drain tick, seeded OFF: the activation lock an admin opens in
-- Logs > Job runs, beside the orchestration switches. Never deleted.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('automation_event_bus', 'Automation event bus drain (ordered, deduped, dead-letter replay)',
   'تفريغ ناقل أحداث الأتمتة (مرتب، بلا تكرار، إعادة الرسائل الميتة)', 'hourly', false)
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE definer_role text; app_role text;
BEGIN
  SELECT rolname INTO definer_role FROM pg_roles WHERE rolname IN ('sham_definer', 'pmis_definer') ORDER BY rolname LIMIT 1;
  SELECT rolname INTO app_role FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app') ORDER BY rolname LIMIT 1;
  IF definer_role IS NOT NULL THEN
    EXECUTE format('ALTER FUNCTION public.automation_event_subject_key(jsonb, text) OWNER TO %I', definer_role);
    EXECUTE format('ALTER FUNCTION public.automation_event_bus_json(integer) OWNER TO %I', definer_role);
    EXECUTE format('ALTER FUNCTION public.admin_automation_event_replay(bigint, text) OWNER TO %I', definer_role);
  END IF;
  REVOKE ALL ON FUNCTION public.automation_event_subject_key(jsonb, text),
    public.automation_event_bus_json(integer),
    public.admin_automation_event_replay(bigint, text) FROM PUBLIC;
  IF definer_role IS NOT NULL THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.automation_event_subject_key(jsonb, text),'
      || ' public.automation_event_bus_json(integer), public.admin_automation_event_replay(bigint, text) TO %I', definer_role);
  END IF;
  IF app_role IS NOT NULL THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.automation_event_bus_json(integer),'
      || ' public.admin_automation_event_replay(bigint, text) TO %I', app_role);
  END IF;
END $$;
