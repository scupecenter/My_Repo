-- 99996_durable_job_circuit_settings (contract 0.15.99996): circuit breaker,
-- full settings and the admin monitor for the durable job engine (99995).
-- Mirror: db/sql/99996_durable_job_circuit_settings.sql (kept byte-identical).
--
-- 99995 shipped the queue (SKIP LOCKED claim, lease/fencing, backoff, dead
-- letter) with the worker numbers compiled in and no circuit breaker. This
-- migration completes the engine without changing its guarantees:
--   * Circuit breaker per (queue, kind), shared by every worker process in
--     durable_job_circuits: failure_threshold consecutive failures open the
--     circuit, the claim then skips that kind without burning an attempt for
--     open_seconds, half-open admits at most half_open_probes concurrent
--     probes, success_threshold probe successes close it and one probe
--     failure re-opens it. Open/close transitions are audited and an open
--     circuit alerts System Admins through the central notifications unit
--     (settings circuit.alert). An admin resets a circuit with a reason.
--     The state machine and setting names mirror the integration circuit
--     breaker (99994, apps/api/src/integrations/framework/circuit-breaker.ts).
--   * Full settings in the one settings store under jobs.durable, declared
--     in the central settings registry: automation master switch (pauses
--     claiming, never enqueue, beside the job_registry durable_jobs loop
--     switch), concurrency, poll interval, lease seconds, retention days,
--     default max attempts, retry backoff base/cap and the circuit breaker
--     settings. Defaults are exactly the 99995 compiled-in values, so an
--     install that never opens the screen behaves as before. Saved by an
--     admin.settings editor with a reason, If-Match version and one audit
--     row (admin_set_durable_job_settings).
--   * Admin monitor door durable_job_monitor: settings in force, loop state,
--     live counts per queue/status, every circuit and the dead letter, for
--     the Logs > Job runs screen (GET /settings/durable-jobs). Dead-letter
--     requeue keeps the 99995 door; circuit reset is audited.
-- Doors keep the 99995 caller rules: worker doors only as the signed
-- durable_jobs job, admin doors need admin.settings edit. The circuits table
-- is guarded, forced RLS, definer-only, data-reset KEEP. Additive, SAFE TO
-- REPEAT.

-- The settings row, seeded with the 99995 compiled-in values.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('jobs.durable', '{"enabled": true, "concurrency": 4, "poll_ms": 1000, "lease_seconds": 60, "retention_days": 30, "default_max_attempts": 5, "backoff_base_seconds": 5, "backoff_cap_seconds": 3600, "circuit": {"enabled": true, "failure_threshold": 5, "open_seconds": 60, "half_open_probes": 1, "success_threshold": 1, "alert": true}, "version": 0}'::jsonb,
   'Durable job engine (99995/99996): automation switch, concurrency, poll, lease, retention, retry backoff and the per-kind circuit breaker. Edited from Logs > Job runs.', now())
ON CONFLICT (key) DO NOTHING;

-- Declared once in the central settings registry (9639), like 9658.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('jobs.durable', 'automation', 'object', '{"enabled": true, "concurrency": 4, "poll_ms": 1000, "lease_seconds": 60, "retention_days": 30, "default_max_attempts": 5, "backoff_base_seconds": 5, "backoff_cap_seconds": 3600, "circuit": {"enabled": true, "failure_threshold": 5, "open_seconds": 60, "half_open_probes": 1, "success_threshold": 1, "alert": true}, "version": 0}'::jsonb, 'admin_set_durable_job_settings', '/logs/job-runs', 'Durable job engine (migrations 99995/99996): PostgreSQL SKIP LOCKED queue automation switch, concurrency, poll interval, lease, retention, default attempts, retry backoff and the per-kind circuit breaker (threshold, open seconds, half-open probes, success threshold, alert).', 'settings registry durable jobs key (99996): key seeded by the durable job engine carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","concurrency","poll_ms","lease_seconds","retention_days","default_max_attempts","backoff_base_seconds","backoff_cap_seconds","circuit","version"]}'::jsonb, '{"control":"json","section":"logs/job-runs","label_en":"Durable job engine","label_ar":"محرك المهام المتين","order":102}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/logs/job-runs","en":"Job runs screen","ar":"شاشة تشغيل المهام"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.durable_job_circuits (
  queue                text NOT NULL CHECK (queue ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  kind                 text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_.-]{0,119}$'),
  state                text NOT NULL DEFAULT 'closed' CHECK (state IN ('closed', 'open', 'half_open')),
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  half_open_successes  integer NOT NULL DEFAULT 0 CHECK (half_open_successes >= 0),
  opened_at            timestamptz,
  last_error           text,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (queue, kind),
  CHECK ((state = 'open') = (opened_at IS NOT NULL))
);

DO $$
BEGIN
  EXECUTE 'DROP TRIGGER IF EXISTS b_durable_job_circuits_guarded ON public.durable_job_circuits';
  EXECUTE 'CREATE TRIGGER b_durable_job_circuits_guarded BEFORE INSERT OR UPDATE OR DELETE '
    || 'ON public.durable_job_circuits FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()';
  EXECUTE 'REVOKE ALL ON public.durable_job_circuits FROM PUBLIC';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.durable_job_circuits TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE, DELETE ON public.durable_job_circuits TO pmis_reset_owner';
  EXECUTE 'ALTER TABLE public.durable_job_circuits ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.durable_job_circuits FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.durable_job_circuits';
  EXECUTE format('CREATE POLICY rls_definer ON public.durable_job_circuits TO %s USING (true) WITH CHECK (true)',
    (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
      WHERE rolname IN ('pmis_definer', 'sham_definer', 'pmis_identity_owner',
                        'sham_identity_owner', 'pmis_reset_owner', 'sham_reset_owner')));
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.durable_job_circuits FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;

-- The settings in force: shipped defaults merged under the stored row, the
-- circuit object merged key by key so a partial save can never drop a knob.
CREATE OR REPLACE FUNCTION public.durable_job_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT defaults || stored
         || jsonb_build_object('circuit',
              (defaults -> 'circuit') || coalesce(stored -> 'circuit', '{}'::jsonb))
    FROM (SELECT '{"enabled": true, "concurrency": 4, "poll_ms": 1000, "lease_seconds": 60, "retention_days": 30, "default_max_attempts": 5, "backoff_base_seconds": 5, "backoff_cap_seconds": 3600, "circuit": {"enabled": true, "failure_threshold": 5, "open_seconds": 60, "half_open_probes": 1, "success_threshold": 1, "alert": true}, "version": 0}'::jsonb AS defaults,
                 coalesce((SELECT value FROM public.settings WHERE key = 'jobs.durable'), '{}'::jsonb) AS stored) s
$$;

-- Worker/admin read: the settings, the job_registry loop state and the
-- version, in one door so the worker tick and the screen agree.
CREATE OR REPLACE FUNCTION public.durable_job_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'durable_jobs' THEN
    PERFORM public.durable_job_require_admin();
  END IF;
  cfg := public.durable_job_settings_json();
  RETURN cfg || jsonb_build_object(
    'loop_on', coalesce((SELECT is_active FROM public.job_registry WHERE code = 'durable_jobs'), true));
END $$;

-- Admin save: every knob validated to its range, unknown keys refused, the
-- version moves once, one audit row. A stale If-Match version is refused.
CREATE OR REPLACE FUNCTION public.admin_set_durable_job_settings(
  p_cfg jsonb, p_reason text, p_version integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb; k text; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.durable_job_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'Durable job settings is an object.'))));
  END IF;
  IF jsonb_typeof(p_cfg -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || jsonb_build_object('path', '/enabled', 'code', 'invalid', 'message', 'enabled is true or false.');
  END IF;
  FOREACH k IN ARRAY ARRAY['concurrency:1:100', 'poll_ms:100:60000', 'lease_seconds:5:3600',
                           'retention_days:1:3650', 'default_max_attempts:1:100',
                           'backoff_base_seconds:1:3600', 'backoff_cap_seconds:1:86400'] LOOP
    IF jsonb_typeof(p_cfg -> split_part(k, ':', 1)) IS DISTINCT FROM 'number'
       OR (p_cfg ->> split_part(k, ':', 1))::numeric <> trunc((p_cfg ->> split_part(k, ':', 1))::numeric)
       OR (p_cfg ->> split_part(k, ':', 1))::numeric < split_part(k, ':', 2)::numeric
       OR (p_cfg ->> split_part(k, ':', 1))::numeric > split_part(k, ':', 3)::numeric THEN
      errs := errs || jsonb_build_object('path', '/' || split_part(k, ':', 1), 'code', 'invalid',
        'message', split_part(k, ':', 1) || ' is a whole number from ' || split_part(k, ':', 2) || ' to ' || split_part(k, ':', 3) || '.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_cfg -> 'circuit') IS DISTINCT FROM 'object' THEN
    errs := errs || jsonb_build_object('path', '/circuit', 'code', 'invalid', 'message', 'circuit is an object.');
  ELSE
    FOREACH k IN ARRAY ARRAY['enabled', 'alert'] LOOP
      IF jsonb_typeof(p_cfg -> 'circuit' -> k) IS DISTINCT FROM 'boolean' THEN
        errs := errs || jsonb_build_object('path', '/circuit/' || k, 'code', 'invalid', 'message', k || ' is true or false.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['failure_threshold:1:100', 'open_seconds:5:86400',
                             'half_open_probes:1:10', 'success_threshold:1:10'] LOOP
      IF jsonb_typeof(p_cfg -> 'circuit' -> split_part(k, ':', 1)) IS DISTINCT FROM 'number'
         OR (p_cfg -> 'circuit' ->> split_part(k, ':', 1))::numeric <> trunc((p_cfg -> 'circuit' ->> split_part(k, ':', 1))::numeric)
         OR (p_cfg -> 'circuit' ->> split_part(k, ':', 1))::numeric < split_part(k, ':', 2)::numeric
         OR (p_cfg -> 'circuit' ->> split_part(k, ':', 1))::numeric > split_part(k, ':', 3)::numeric THEN
        errs := errs || jsonb_build_object('path', '/circuit/' || split_part(k, ':', 1), 'code', 'invalid',
          'message', split_part(k, ':', 1) || ' is a whole number from ' || split_part(k, ':', 2) || ' to ' || split_part(k, ':', 3) || '.');
      END IF;
    END LOOP;
    IF (p_cfg -> 'circuit') - 'enabled' - 'failure_threshold' - 'open_seconds'
         - 'half_open_probes' - 'success_threshold' - 'alert' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/circuit', 'code', 'unknown_key', 'message', 'Unknown circuit setting.');
    END IF;
  END IF;
  IF p_cfg - 'enabled' - 'concurrency' - 'poll_ms' - 'lease_seconds' - 'retention_days'
       - 'default_max_attempts' - 'backoff_base_seconds' - 'backoff_cap_seconds' - 'circuit' <> '{}'::jsonb THEN
    errs := errs || jsonb_build_object('path', '/', 'code', 'unknown_key', 'message', 'Unknown durable job setting.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  SELECT value INTO before FROM public.settings WHERE key = 'jobs.durable' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> coalesce((before ->> 'version')::int, 0) THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The durable job settings changed since you read them. Reload and try again.'));
  END IF;
  after := p_cfg || jsonb_build_object('version', coalesce((before ->> 'version')::int, 0) + 1);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('jobs.durable', after, 'Durable job engine (99995/99996): automation switch, concurrency, poll, lease, retention, retry backoff and the per-kind circuit breaker. Edited from Logs > Job runs.', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  PERFORM public.log_audit_write('durable_job_settings_update', 'setting', 'jobs.durable', before, after, btrim(p_reason));
  PERFORM pg_notify('durable_jobs', 'settings');
  RETURN public.durable_job_settings();
END $$;

-- Record one outcome on the (queue, kind) circuit. Mirrors circuitRecord in
-- integrations/framework/circuit-breaker.ts (99994): a success closes (after
-- success_threshold probe successes while half-open), failure_threshold
-- consecutive failures open, one half-open probe failure re-opens. Opening
-- audits and alerts System Admins when circuit.alert is on; closing audits.
CREATE OR REPLACE FUNCTION public.durable_job_circuit_record(
  p_queue text, p_kind text, p_ok boolean, p_error text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.durable_job_settings_json() -> 'circuit';
        r public.durable_job_circuits%ROWTYPE; rcpts uuid[]; was text;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    RETURN jsonb_build_object('state', 'disabled', 'transitioned', false);
  END IF;
  INSERT INTO public.durable_job_circuits (queue, kind) VALUES (p_queue, p_kind)
  ON CONFLICT (queue, kind) DO NOTHING;
  SELECT * INTO r FROM public.durable_job_circuits
   WHERE queue = p_queue AND kind = p_kind FOR UPDATE;
  was := r.state;
  -- An open circuit past its cooldown is half-open for the next outcome.
  IF r.state = 'open' AND r.opened_at + make_interval(secs => (cfg ->> 'open_seconds')::int) <= now() THEN
    r.state := 'half_open'; r.half_open_successes := 0;
  END IF;
  IF p_ok THEN
    IF r.state = 'half_open' AND r.half_open_successes + 1 < (cfg ->> 'success_threshold')::int THEN
      UPDATE public.durable_job_circuits SET state = 'half_open', opened_at = NULL,
        half_open_successes = r.half_open_successes + 1, updated_at = now()
       WHERE queue = p_queue AND kind = p_kind;
      RETURN jsonb_build_object('state', 'half_open', 'transitioned', false);
    END IF;
    UPDATE public.durable_job_circuits SET state = 'closed', opened_at = NULL,
      consecutive_failures = 0, half_open_successes = 0, last_error = NULL, updated_at = now()
     WHERE queue = p_queue AND kind = p_kind;
    IF was <> 'closed' THEN
      PERFORM public.ext_audit('durable_job_circuit_closed', 'durable_job_circuit',
        p_queue || '/' || p_kind, NULL,
        jsonb_build_object('queue', p_queue, 'kind', p_kind), 'Durable job circuit closed');
    END IF;
    RETURN jsonb_build_object('state', 'closed', 'transitioned', was <> 'closed');
  END IF;
  IF r.state = 'half_open' OR r.consecutive_failures + 1 >= (cfg ->> 'failure_threshold')::int THEN
    UPDATE public.durable_job_circuits SET state = 'open', opened_at = now(),
      consecutive_failures = r.consecutive_failures + 1, half_open_successes = 0,
      last_error = left(coalesce(p_error, 'failed'), 2000), updated_at = now()
     WHERE queue = p_queue AND kind = p_kind;
    IF was <> 'open' THEN
      PERFORM public.ext_audit('durable_job_circuit_opened', 'durable_job_circuit',
        p_queue || '/' || p_kind, NULL,
        jsonb_build_object('queue', p_queue, 'kind', p_kind,
          'consecutive_failures', r.consecutive_failures + 1,
          'open_seconds', (cfg ->> 'open_seconds')::int,
          'error', left(coalesce(p_error, 'failed'), 500)),
        'Durable job circuit opened');
      IF coalesce((cfg ->> 'alert')::boolean, true) THEN
        SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
        IF rcpts IS NOT NULL THEN
          PERFORM public.notify_emit(rcpts, 'alert_rule',
            left('Durable job circuit opened: ' || p_kind, 300),
            left('Queue ' || p_queue || ', kind ' || p_kind || ' failed '
                 || (r.consecutive_failures + 1) || ' time(s) in a row; claiming pauses for '
                 || (cfg ->> 'open_seconds') || ' second(s), then probes. Last error: '
                 || left(coalesce(p_error, 'failed'), 500), 1000),
            '/logs/job-runs', NULL, NULL, 'durable_jobs', 'title_window', interval '1 hour');
        END IF;
      END IF;
    END IF;
    RETURN jsonb_build_object('state', 'open', 'transitioned', was <> 'open');
  END IF;
  UPDATE public.durable_job_circuits SET state = r.state,
    opened_at = CASE WHEN r.state = 'open' THEN r.opened_at ELSE NULL END,
    consecutive_failures = r.consecutive_failures + 1,
    last_error = left(coalesce(p_error, 'failed'), 2000), updated_at = now()
   WHERE queue = p_queue AND kind = p_kind;
  RETURN jsonb_build_object('state', r.state, 'transitioned', false);
END $$;

-- Admin circuit reset: close and zero one circuit with a reason, audited.
CREATE OR REPLACE FUNCTION public.durable_job_circuit_reset(
  p_queue text, p_kind text, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.durable_job_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.durable_job_circuits SET state = 'closed', opened_at = NULL,
    consecutive_failures = 0, half_open_successes = 0, last_error = NULL, updated_at = now()
   WHERE queue = p_queue AND kind = p_kind;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('applied', false); END IF;
  PERFORM public.ext_audit('durable_job_circuit_reset', 'durable_job_circuit',
    p_queue || '/' || p_kind, NULL,
    jsonb_build_object('queue', p_queue, 'kind', p_kind, 'reason', btrim(p_reason)),
    'Durable job circuit reset by an admin');
  PERFORM pg_notify('durable_jobs', p_queue);
  RETURN jsonb_build_object('applied', true, 'queue', p_queue, 'kind', p_kind, 'state', 'closed');
END $$;

-- Enqueue (99995) with the settings default for max attempts when the caller
-- does not name one; everything else is the 99995 door unchanged.
CREATE OR REPLACE FUNCTION public.durable_job_enqueue(
  p_queue text, p_kind text, p_payload jsonb DEFAULT '{}',
  p_idempotency_key text DEFAULT NULL, p_run_at timestamptz DEFAULT NULL,
  p_priority integer DEFAULT 0, p_max_attempts integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.durable_jobs%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'permission denied: durable_job_enqueue needs a signed person or job context'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_queue IS NULL OR p_queue !~ '^[a-z][a-z0-9_.-]{0,79}$' THEN
    RAISE EXCEPTION 'durable job: not a queue name' USING ERRCODE = 'check_violation';
  END IF;
  IF p_kind IS NULL OR p_kind !~ '^[a-z][a-z0-9_.-]{0,119}$' THEN
    RAISE EXCEPTION 'durable job: not a kind name' USING ERRCODE = 'check_violation';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' OR pg_column_size(p_payload) > 262144 THEN
    RAISE EXCEPTION 'durable job: payload must be a JSON object of at most 256 KB' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.durable_jobs (queue, kind, payload, idempotency_key, run_at, priority, max_attempts)
  VALUES (p_queue, p_kind, p_payload, nullif(btrim(p_idempotency_key), ''),
          coalesce(p_run_at, now()), least(greatest(coalesce(p_priority, 0), -100), 100),
          least(greatest(coalesce(p_max_attempts,
            (public.durable_job_settings_json() ->> 'default_max_attempts')::int, 5), 1), 100))
  ON CONFLICT (queue, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
  RETURNING * INTO r;
  IF r.id IS NULL THEN
    SELECT * INTO r FROM public.durable_jobs
     WHERE queue = p_queue AND idempotency_key = nullif(btrim(p_idempotency_key), '');
    RETURN jsonb_build_object('id', r.id, 'queue', r.queue, 'kind', r.kind,
                              'status', r.status, 'deduplicated', true);
  END IF;
  PERFORM pg_notify('durable_jobs', p_queue);
  RETURN jsonb_build_object('id', r.id, 'queue', r.queue, 'kind', r.kind,
                            'status', r.status, 'deduplicated', false);
END $$;

-- Claim (99995) plus the circuit breaker: a kind whose circuit is open and
-- still cooling down is skipped without burning an attempt; a half-open
-- kind (cooldown elapsed) admits at most half_open_probes concurrent probes.
-- The automation master switch and the loop switch pause claiming here too,
-- so no worker process can claim past an admin pause; enqueue is never
-- gated. A null lease takes the settings lease.
CREATE OR REPLACE FUNCTION public.durable_job_claim(
  p_queue text, p_worker text, p_limit integer DEFAULT 1,
  p_lease_seconds integer DEFAULT NULL, p_kinds text[] DEFAULT NULL
) RETURNS TABLE (id uuid, queue text, kind text, payload jsonb, idempotency_key text,
                 attempts integer, max_attempts integer, claim_token uuid,
                 lease_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.durable_job_settings_json(); ccfg jsonb;
BEGIN
  PERFORM public.durable_job_require_worker();
  IF p_worker IS NULL OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'durable job: not a worker name' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true)
     OR NOT coalesce((SELECT is_active FROM public.job_registry WHERE code = 'durable_jobs'), true) THEN
    RETURN;
  END IF;
  ccfg := cfg -> 'circuit';
  RETURN QUERY
  WITH due AS (
    SELECT j.id
      FROM public.durable_jobs j
      LEFT JOIN public.durable_job_circuits c ON c.queue = j.queue AND c.kind = j.kind
     WHERE j.queue = p_queue
       AND (p_kinds IS NULL OR j.kind = ANY (p_kinds))
       AND j.attempts < j.max_attempts
       AND ((j.status = 'pending' AND j.run_at <= now())
            OR (j.status = 'running' AND j.lease_expires_at <= now()))
       AND (NOT coalesce((ccfg ->> 'enabled')::boolean, true)
            OR c.queue IS NULL OR c.state = 'closed'
            OR (c.state IN ('open', 'half_open')
                AND c.opened_at IS NOT NULL
                AND c.opened_at + make_interval(secs => (ccfg ->> 'open_seconds')::int) <= now()
                AND (SELECT count(*) FROM public.durable_jobs p
                      WHERE p.queue = j.queue AND p.kind = j.kind AND p.status = 'running'
                        AND p.lease_expires_at > now()) < (ccfg ->> 'half_open_probes')::int)
            OR (c.state = 'half_open' AND c.opened_at IS NULL
                AND (SELECT count(*) FROM public.durable_jobs p
                      WHERE p.queue = j.queue AND p.kind = j.kind AND p.status = 'running'
                        AND p.lease_expires_at > now()) < (ccfg ->> 'half_open_probes')::int))
     ORDER BY j.priority DESC, j.run_at, j.created_at
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 100)
     FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE public.durable_jobs j SET
    status = 'running', attempts = j.attempts + 1,
    lease_owner = btrim(p_worker),
    lease_expires_at = now() + make_interval(secs => least(greatest(
      coalesce(p_lease_seconds, (cfg ->> 'lease_seconds')::int, 60), 5), 3600)),
    heartbeat_at = now(), claim_token = gen_random_uuid(), updated_at = now()
  FROM due WHERE j.id = due.id
  RETURNING j.id, j.queue, j.kind, j.payload, j.idempotency_key,
            j.attempts, j.max_attempts, j.claim_token, j.lease_expires_at;
END $$;

-- Complete (99995) plus the circuit success record.
CREATE OR REPLACE FUNCTION public.durable_job_complete(
  p_id uuid, p_claim_token uuid, p_result jsonb DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.durable_jobs%ROWTYPE;
BEGIN
  PERFORM public.durable_job_require_worker();
  UPDATE public.durable_jobs SET
    status = 'succeeded', result = p_result, completed_at = now(),
    lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL,
    last_error = NULL, updated_at = now()
  WHERE id = p_id AND status = 'running' AND claim_token = p_claim_token
  RETURNING * INTO r;
  IF r.id IS NULL THEN RETURN false; END IF;
  PERFORM public.durable_job_circuit_record(r.queue, r.kind, true, NULL);
  RETURN true;
END $$;

-- Fail (99995) with the settings backoff base/cap, the circuit failure
-- record on both paths, and the monitor link on the dead-letter alert.
CREATE OR REPLACE FUNCTION public.durable_job_fail(
  p_id uuid, p_claim_token uuid, p_error text, p_retryable boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.durable_jobs%ROWTYPE; delay_s double precision; rcpts uuid[];
        cfg jsonb := public.durable_job_settings_json(); circuit jsonb;
BEGIN
  PERFORM public.durable_job_require_worker();
  SELECT * INTO r FROM public.durable_jobs
   WHERE id = p_id AND status = 'running' AND claim_token = p_claim_token FOR UPDATE;
  IF r.id IS NULL THEN RETURN jsonb_build_object('applied', false); END IF;
  circuit := public.durable_job_circuit_record(r.queue, r.kind, false, p_error);
  IF NOT coalesce(p_retryable, true) OR r.attempts >= r.max_attempts THEN
    UPDATE public.durable_jobs SET
      status = 'dead', dead_at = now(), last_error = left(coalesce(p_error, 'failed'), 2000),
      lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
    WHERE id = r.id;
    PERFORM public.ext_audit('durable_job_dead', 'durable_job', r.id::text, NULL,
      jsonb_build_object('queue', r.queue, 'kind', r.kind, 'attempts', r.attempts,
                         'max_attempts', r.max_attempts, 'error', left(coalesce(p_error, 'failed'), 500)),
      'Durable job dead-lettered');
    SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
    IF rcpts IS NOT NULL THEN
      PERFORM public.notify_emit(rcpts, 'alert_rule',
        left('Durable job dead-lettered: ' || r.kind, 300),
        left('Queue ' || r.queue || ', kind ' || r.kind || ' failed ' || r.attempts
             || ' attempt(s) and is in the dead letter. Last error: '
             || left(coalesce(p_error, 'failed'), 500), 1000),
        '/logs/job-runs', NULL, NULL, 'durable_jobs', 'title_window', interval '1 hour');
    END IF;
    RETURN jsonb_build_object('applied', true, 'status', 'dead', 'circuit', circuit);
  END IF;
  delay_s := least((cfg ->> 'backoff_cap_seconds')::double precision,
                   (cfg ->> 'backoff_base_seconds')::double precision * power(2, r.attempts - 1));
  delay_s := delay_s + (abs(hashtext(r.id::text || ':' || r.attempts)) % 1000) / 1000.0 * delay_s / 4;
  UPDATE public.durable_jobs SET
    status = 'pending', run_at = now() + make_interval(secs => delay_s),
    last_error = left(coalesce(p_error, 'failed'), 2000),
    lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
  WHERE id = r.id
  RETURNING run_at INTO r.run_at;
  RETURN jsonb_build_object('applied', true, 'status', 'pending', 'run_at', r.run_at,
                            'backoff_seconds', round(delay_s::numeric, 3), 'circuit', circuit);
END $$;

-- Recover (99995): an exhausted lease expiry is also a circuit failure, so a
-- kind that crashes every worker opens its circuit instead of looping.
CREATE OR REPLACE FUNCTION public.durable_job_recover() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE requeued integer; dead integer; r record;
BEGIN
  PERFORM public.durable_job_require_worker();
  dead := 0;
  FOR r IN
    UPDATE public.durable_jobs SET
      status = 'dead', dead_at = now(),
      last_error = coalesce(last_error, 'lease expired on the final attempt (worker lost)'),
      lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
    WHERE status = 'running' AND lease_expires_at <= now() AND attempts >= max_attempts
    RETURNING queue, kind, last_error
  LOOP
    dead := dead + 1;
    PERFORM public.durable_job_circuit_record(r.queue, r.kind, false, r.last_error);
  END LOOP;
  WITH swept AS (
    UPDATE public.durable_jobs SET
      status = 'pending', run_at = now(),
      lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
    WHERE status = 'running' AND lease_expires_at <= now()
    RETURNING id)
  SELECT count(*) INTO requeued FROM swept;
  RETURN jsonb_build_object('requeued', requeued, 'dead', dead);
END $$;

-- The admin monitor: settings in force, loop state, live counts, circuits
-- (half-open derived past the cooldown) and the dead letter, one read.
CREATE OR REPLACE FUNCTION public.durable_job_monitor() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.durable_job_settings_json(); ccfg jsonb;
BEGIN
  PERFORM public.durable_job_require_admin();
  ccfg := cfg -> 'circuit';
  RETURN jsonb_build_object(
    'settings', cfg,
    'version', coalesce((cfg ->> 'version')::int, 0),
    'loop_on', coalesce((SELECT is_active FROM public.job_registry WHERE code = 'durable_jobs'), true),
    'can_edit', true,
    'stats', public.durable_job_stats(),
    'circuits', coalesce((SELECT jsonb_agg(row ORDER BY row ->> 'queue', row ->> 'kind') FROM (
      SELECT jsonb_build_object('queue', queue, 'kind', kind,
               'state', CASE WHEN NOT coalesce((ccfg ->> 'enabled')::boolean, true) THEN 'disabled'
                             WHEN state = 'open' AND opened_at + make_interval(secs => (ccfg ->> 'open_seconds')::int) <= now() THEN 'half_open'
                             ELSE state END,
               'consecutive_failures', consecutive_failures,
               'half_open_successes', half_open_successes,
               'opened_at', opened_at, 'last_error', last_error, 'updated_at', updated_at) AS row
        FROM public.durable_job_circuits) s), '[]'::jsonb),
    'dead', public.durable_job_dead_list(50),
    'generated_at', now());
END $$;

-- Ownership and EXECUTE, the 99995 pattern.
DO $$
DECLARE definer_role text; f text;
BEGIN
  SELECT rolname INTO definer_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'pmis_definer') ORDER BY rolname DESC LIMIT 1;
  IF definer_role IS NOT NULL THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.durable_job_circuits TO %I', definer_role);
    FOREACH f IN ARRAY ARRAY[
      'durable_job_settings_json()', 'durable_job_settings()',
      'admin_set_durable_job_settings(jsonb,text,integer)',
      'durable_job_circuit_record(text,text,boolean,text)',
      'durable_job_circuit_reset(text,text,text)',
      'durable_job_enqueue(text,text,jsonb,text,timestamptz,integer,integer)',
      'durable_job_claim(text,text,integer,integer,text[])',
      'durable_job_complete(uuid,uuid,jsonb)',
      'durable_job_fail(uuid,uuid,text,boolean)',
      'durable_job_recover()', 'durable_job_monitor()'] LOOP
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', f, definer_role);
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
          (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
      END IF;
    END LOOP;
  END IF;
END $$;

-- Data reset: circuit rows are operational state (KEEP, like the queue).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''durable_job_circuits''' IN def) = 0 THEN
    IF position('''durable_jobs'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: durable_jobs anchor was not found'; END IF;
    def := replace(def, '''durable_jobs'', ', '''durable_jobs'', ''durable_job_circuits'', ');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('durable_job_circuit_settings_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99996, 'settings_key', 'jobs.durable'),
        'Circuit breaker, full settings and admin monitor for the durable job engine (migration 99996, contract 0.15.99996).');
