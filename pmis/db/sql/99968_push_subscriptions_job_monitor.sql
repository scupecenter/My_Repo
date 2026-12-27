-- 99968_push_subscriptions_job_monitor: points 23 and 26 completion.
-- Mirror: db/sql/99968_push_subscriptions_job_monitor.sql (kept identical to
-- prisma/migrations/99968_push_subscriptions_job_monitor/migration.sql).
--
-- WHAT THIS CHANGES. (23) Web Push subscription management for the System
-- Admin: a masked subscription list (person, endpoint host only, browser,
-- created/last-pushed, failure count — endpoint and keys never leave the
-- server), an audited remove, and server-only test targets so the admin can
-- send a test push to their own browsers or one chosen subscription.
-- (26) Background-job monitor: one read model over job_runs (counts by
-- outcome, running now, per-code last run and failures, the four activation
-- loops), plus operator controls (automation on/off, concurrency ceiling for
-- bulk retry/replay, retry base minutes, retry attempt ceiling, job_runs
-- retention days) in one guarded single-row table, saved with a reason and
-- audited; the daily log_purge job applies the retention through a job-only
-- door. No second queue engine: the SKIP LOCKED engine, mail outbox retry
-- and automation dead-letter replay stay the carriers. Additive, guarded,
-- RLS definer-only, data-reset KEEP. Sorts after 99975 so push_subscriptions,
-- job_runs, job_registry and the data-reset objects exist.

CREATE TABLE IF NOT EXISTS public.job_monitor_controls (
  id                  integer PRIMARY KEY CHECK (id = 1),
  automation_enabled  boolean NOT NULL DEFAULT true,
  concurrency         integer NOT NULL DEFAULT 4 CHECK (concurrency BETWEEN 1 AND 16),
  retry_base_minutes  integer NOT NULL DEFAULT 15 CHECK (retry_base_minutes BETWEEN 1 AND 1440),
  retry_max_attempts  integer NOT NULL DEFAULT 5 CHECK (retry_max_attempts BETWEEN 0 AND 20),
  retention_days      integer NOT NULL DEFAULT 180 CHECK (retention_days BETWEEN 7 AND 3650),
  version             integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  updated_by          uuid
);
INSERT INTO public.job_monitor_controls (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON public.job_monitor_controls FROM PUBLIC';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.job_monitor_controls TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.job_monitor_controls TO pmis_reset_owner';
  EXECUTE 'ALTER TABLE public.job_monitor_controls ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.job_monitor_controls FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.job_monitor_controls';
  EXECUTE 'CREATE POLICY rls_definer ON public.job_monitor_controls TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.job_monitor_controls FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;
ALTER TABLE public.job_monitor_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_monitor_controls FORCE ROW LEVEL SECURITY;

-- Point 23: the admin subscription list, masked (host only, never keys).
CREATE OR REPLACE FUNCTION public.push_admin_subscriptions_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'web push: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'user_id', s.user_id, 'user_name', u.display_name,
      'endpoint_host', split_part(split_part(s.endpoint, '://', 2), '/', 1),
      'user_agent', s.user_agent, 'created_at', s.created_at,
      'last_pushed_at', s.last_pushed_at, 'failed_count', s.failed_count,
      'mine', s.user_id = public.app_actor()) ORDER BY s.created_at DESC)
    FROM public.push_subscriptions s JOIN public.users u ON u.id = s.user_id), '[]'::jsonb));
END $$;

-- Point 23: audited admin removal of one subscription (reason required).
CREATE OR REPLACE FUNCTION public.push_admin_subscription_remove(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'web push: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  DELETE FROM public.push_subscriptions WHERE id = p_id RETURNING user_id INTO v_user;
  IF v_user IS NULL THEN RAISE EXCEPTION 'the subscription does not exist' USING ERRCODE = 'no_data_found'; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('push_subscription_remove', 'push_subscription', p_id::text,
          jsonb_build_object('user_id', v_user), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'removed', true);
END $$;

-- Point 23: server-only test targets. With p_id, that one subscription
-- (System Admin); without, the caller's own browsers. Endpoint and keys are
-- returned to the API process only and never serialised over HTTP.
CREATE OR REPLACE FUNCTION public.push_test_targets_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_id IS NOT NULL AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'web push: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint,
      'p256dh', s.p256dh, 'auth', s.auth) ORDER BY s.created_at DESC)
    FROM public.push_subscriptions s
    WHERE (p_id IS NOT NULL AND s.id = p_id)
       OR (p_id IS NULL AND s.user_id = public.app_actor())), '[]'::jsonb));
END $$;

-- Point 26: the monitor read model over job_runs plus the controls row.
CREATE OR REPLACE FUNCTION public.job_monitor_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_controls jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'job monitor: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT jsonb_build_object('automation_enabled', automation_enabled, 'concurrency', concurrency,
    'retry_base_minutes', retry_base_minutes, 'retry_max_attempts', retry_max_attempts,
    'retention_days', retention_days, 'version', version, 'updated_at', updated_at)
    INTO v_controls FROM public.job_monitor_controls WHERE id = 1;
  RETURN jsonb_build_object(
    'controls', v_controls,
    'counts_24h', (SELECT jsonb_build_object(
      'running', count(*) FILTER (WHERE outcome = 'running'),
      'ok', count(*) FILTER (WHERE outcome = 'ok'),
      'failed', count(*) FILTER (WHERE outcome = 'failed'),
      'skipped', count(*) FILTER (WHERE outcome = 'skipped'))
      FROM public.job_runs WHERE started_at >= now() - interval '24 hours'),
    'running_now', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', name,
      'started_at', started_at, 'host', host) ORDER BY started_at)
      FROM public.job_runs WHERE outcome = 'running'), '[]'::jsonb),
    'oldest_running_at', (SELECT min(started_at) FROM public.job_runs WHERE outcome = 'running'),
    'recent', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', name, 'outcome', outcome,
        'started_at', started_at, 'finished_at', finished_at, 'error', error)
        ORDER BY started_at DESC)
      FROM (SELECT * FROM public.job_runs ORDER BY started_at DESC LIMIT 500) r), '[]'::jsonb),
    'codes', COALESCE((SELECT jsonb_agg(c ORDER BY c->>'name') FROM (
      SELECT jsonb_build_object('name', r.name,
        'last_started_at', max(r.started_at),
        'last_outcome', (array_agg(r.outcome ORDER BY r.started_at DESC))[1],
        'failures_7d', count(*) FILTER (WHERE r.outcome = 'failed' AND r.started_at >= now() - interval '7 days'),
        'runs_7d', count(*) FILTER (WHERE r.started_at >= now() - interval '7 days'),
        'is_active', COALESCE((SELECT j.is_active FROM public.job_registry j WHERE j.code = r.name), true)) AS c
      FROM public.job_runs r GROUP BY r.name) s), '[]'::jsonb),
    'loops', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', l.code,
      'is_active', COALESCE(j.is_active, false),
      'last_started_at', (SELECT max(started_at) FROM public.job_runs WHERE name = l.code),
      'last_outcome', (SELECT outcome FROM public.job_runs WHERE name = l.code ORDER BY started_at DESC LIMIT 1),
      'failures_7d', (SELECT count(*) FROM public.job_runs WHERE name = l.code AND outcome = 'failed' AND started_at >= now() - interval '7 days'))
      ORDER BY l.code)
      FROM (VALUES ('sales_readiness'), ('ext_sync'), ('jira_sync'), ('approval_escalation')) AS l(code)
      LEFT JOIN public.job_registry j ON j.code = l.code), '[]'::jsonb));
END $$;

-- Point 26: save the operator controls (reason, version, audited).
CREATE OR REPLACE FUNCTION public.admin_save_job_monitor_controls(p jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_old public.job_monitor_controls%ROWTYPE; v_new public.job_monitor_controls%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'job monitor: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO v_old FROM public.job_monitor_controls WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> v_old.version THEN
    RAISE EXCEPTION 'the controls changed since they were read' USING ERRCODE = 'serialization_failure';
  END IF;
  UPDATE public.job_monitor_controls SET
    automation_enabled = COALESCE((p->>'automation_enabled')::boolean, automation_enabled),
    concurrency = COALESCE((p->>'concurrency')::integer, concurrency),
    retry_base_minutes = COALESCE((p->>'retry_base_minutes')::integer, retry_base_minutes),
    retry_max_attempts = COALESCE((p->>'retry_max_attempts')::integer, retry_max_attempts),
    retention_days = COALESCE((p->>'retention_days')::integer, retention_days),
    version = version + 1, updated_at = now(), updated_by = public.app_actor()
  WHERE id = 1 RETURNING * INTO v_new;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason)
  VALUES ('job_monitor_controls_save', 'job_monitor_controls', '1',
    jsonb_build_object('automation_enabled', v_old.automation_enabled, 'concurrency', v_old.concurrency,
      'retry_base_minutes', v_old.retry_base_minutes, 'retry_max_attempts', v_old.retry_max_attempts,
      'retention_days', v_old.retention_days),
    jsonb_build_object('automation_enabled', v_new.automation_enabled, 'concurrency', v_new.concurrency,
      'retry_base_minutes', v_new.retry_base_minutes, 'retry_max_attempts', v_new.retry_max_attempts,
      'retention_days', v_new.retention_days),
    btrim(p_reason));
  RETURN jsonb_build_object('automation_enabled', v_new.automation_enabled, 'concurrency', v_new.concurrency,
    'retry_base_minutes', v_new.retry_base_minutes, 'retry_max_attempts', v_new.retry_max_attempts,
    'retention_days', v_new.retention_days, 'version', v_new.version, 'updated_at', v_new.updated_at);
END $$;

-- Point 26: retention purge, signed log_purge job only.
CREATE OR REPLACE FUNCTION public.job_monitor_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_days integer; v_n bigint;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'log_purge' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed log_purge job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT retention_days INTO v_days FROM public.job_monitor_controls WHERE id = 1;
  DELETE FROM public.job_runs
   WHERE outcome <> 'running' AND started_at < now() - make_interval(days => COALESCE(v_days, 180));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- Point 26: attempts/status of one dead mail / dead automation event, so the
-- operator ceiling (retry_max_attempts) gates bulk retry/replay in the API.
CREATE OR REPLACE FUNCTION public.job_monitor_dead_mail_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'job monitor: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN COALESCE((SELECT jsonb_build_object('status', status, 'attempts', attempts)
    FROM public.mail_outbox WHERE id = p_id), jsonb_build_object('status', 'missing', 'attempts', 0));
END $$;

CREATE OR REPLACE FUNCTION public.job_monitor_dead_event_json(p_seq bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'job monitor: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN COALESCE((SELECT jsonb_build_object('status', status, 'attempts', attempts)
    FROM public.automation_event_outbox WHERE id = p_seq), jsonb_build_object('status', 'missing', 'attempts', 0));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['push_admin_subscriptions_json()',
      'push_admin_subscription_remove(uuid,text)', 'push_test_targets_json(uuid)',
      'job_monitor_json()', 'admin_save_job_monitor_controls(jsonb,text,integer)',
      'job_monitor_purge()', 'job_monitor_dead_mail_json(uuid)', 'job_monitor_dead_event_json(bigint)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION push_admin_subscriptions_json(),
      push_admin_subscription_remove(uuid, text), push_test_targets_json(uuid),
      job_monitor_json(), admin_save_job_monitor_controls(jsonb, text, integer),
      job_monitor_purge(), job_monitor_dead_mail_json(uuid),
      job_monitor_dead_event_json(bigint) TO pmis_app;
  END IF;
END $$;

-- Data-reset coverage: the controls row is operator state, KEEP (99968 pattern).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('job_monitor_controls' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''job_monitor_controls'', ');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('push_subscriptions_job_monitor_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'push_subscriptions_job_monitor',
          'tables', jsonb_build_array('job_monitor_controls')),
        'Points 23 and 26 completion (migration 99968).');

-- job_monitor_purge deletes expired job_runs as pmis_definer: grant + policy,
-- else the whole log_purge transaction rolls back (logs/audit retention too).
DO $$
BEGIN
  EXECUTE 'GRANT SELECT, DELETE ON public.job_runs TO pmis_definer';
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                  WHERE schemaname = 'public' AND tablename = 'job_runs'
                    AND policyname = 'rls_job_monitor_purge') THEN
    EXECUTE 'CREATE POLICY rls_job_monitor_purge ON public.job_runs TO pmis_definer USING (true) WITH CHECK (true)';
  END IF;
END $$;
