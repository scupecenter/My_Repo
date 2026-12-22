-- 99995_durable_job_queue (contract 0.15.99995): the one durable job engine.
-- Mirror: db/sql/99995_durable_job_queue.sql (kept byte-identical).
--
-- PostgreSQL only, no Redis and no new dependency: one table, atomic claim
-- with FOR UPDATE SKIP LOCKED, so any number of worker processes (the api
-- role, the worker role, replicas) drain the same queue and a row is handed
-- to exactly one of them. The existing loops keep their own doors; this is
-- the generic engine for work that must survive a restart and must not run
-- twice:
--   * enqueue is transactional: durable_job_enqueue runs inside the caller's
--     transaction, so the job exists if and only if the business write that
--     asked for it commits. A unique (queue, idempotency_key) makes a retried
--     enqueue return the first row instead of creating a second job.
--   * claim stamps a lease (lease_owner, lease_expires_at, heartbeat_at) and
--     a fresh claim_token fencing token. Heartbeat extends the lease only
--     for the token holder; complete/fail apply only for the token holder,
--     so a worker that lost its lease can never overwrite the new owner.
--   * a worker that dies mid-job loses nothing: when the lease expires the
--     row is claimable again (inline in the claim, and swept by
--     durable_job_recover), which is the restart recovery. Attempts are
--     counted at claim time, so a job that crashes every worker still
--     exhausts its attempts and lands in the dead letter instead of looping.
--   * fail reschedules with exponential backoff and deterministic jitter;
--     exhausting max_attempts (or a non-retryable failure) moves the row to
--     status 'dead' with dead_at and the last error, audited and alerted to
--     System Admins through the central notifications unit. An admin requeues
--     a dead row with a reason (durable_job_requeue_dead, audited).
--   * enqueue sends pg_notify('durable_jobs', queue) so idle workers wake at
--     once; polling stays the fallback, the notify is never load-bearing.
-- Doors: enqueue needs a signed context (a person or any signed job, so a
-- request or a tick can queue work in its own transaction); claim, heartbeat,
-- complete, fail, recover and purge run only as the signed durable_jobs job;
-- the dead-letter list and requeue need an admin.settings editor. The table
-- is guarded, forced RLS, definer-only, data-reset KEEP (operational state,
-- like the delivery logs). The worker loop is the job_registry code
-- durable_jobs, seeded ON; switching it off pauses claiming, never enqueue.
-- Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.durable_jobs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue           text NOT NULL CHECK (queue ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  kind            text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_.-]{0,119}$'),
  payload         jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload) = 'object'),
  idempotency_key text CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 200),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'succeeded', 'dead')),
  priority        integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN -100 AND 100),
  run_at          timestamptz NOT NULL DEFAULT now(),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts    integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 100),
  lease_owner     text,
  lease_expires_at timestamptz,
  heartbeat_at    timestamptz,
  claim_token     uuid,
  last_error      text,
  result          jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz,
  dead_at         timestamptz,
  CHECK ((status = 'running') = (claim_token IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS durable_jobs_idempotency
  ON public.durable_jobs (queue, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS durable_jobs_due
  ON public.durable_jobs (queue, priority DESC, run_at, created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS durable_jobs_lease
  ON public.durable_jobs (lease_expires_at) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS durable_jobs_dead
  ON public.durable_jobs (dead_at DESC) WHERE status = 'dead';

DO $$
BEGIN
  EXECUTE 'DROP TRIGGER IF EXISTS b_durable_jobs_guarded ON public.durable_jobs';
  EXECUTE 'CREATE TRIGGER b_durable_jobs_guarded BEFORE INSERT OR UPDATE OR DELETE '
    || 'ON public.durable_jobs FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()';
  EXECUTE 'REVOKE ALL ON public.durable_jobs FROM PUBLIC';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.durable_jobs TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE, DELETE ON public.durable_jobs TO pmis_reset_owner';
  EXECUTE 'ALTER TABLE public.durable_jobs ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.durable_jobs FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.durable_jobs';
  EXECUTE format('CREATE POLICY rls_definer ON public.durable_jobs TO %s USING (true) WITH CHECK (true)',
    (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
      WHERE rolname IN ('pmis_definer', 'sham_definer', 'pmis_identity_owner',
                        'sham_identity_owner', 'pmis_reset_owner', 'sham_reset_owner')));
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.durable_jobs FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;

-- The worker loop switch (Logs > Job runs), seeded ON: the engine is inert
-- until something enqueues, and enqueue is never gated by the switch.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('durable_jobs', 'Durable job engine (PostgreSQL queue, SKIP LOCKED claim)',
   'محرك المهام المتين (طابور PostgreSQL، مطالبة SKIP LOCKED)', 'minutes', true)
ON CONFLICT (code) DO NOTHING;

-- Caller checks, one per door family. app_ctx_get is signed-only (0069), so
-- a job_name here is proof the transaction began as that job.
CREATE OR REPLACE FUNCTION public.durable_job_require_worker() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'durable_jobs' THEN
    RAISE EXCEPTION 'permission denied: durable job worker doors run only as the signed durable_jobs job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.durable_job_require_admin() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    RAISE EXCEPTION 'permission denied: the durable job dead letter needs an admin.settings editor'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- Enqueue inside the caller's transaction. The same (queue, idempotency_key)
-- returns the first row with deduplicated=true and creates nothing, whatever
-- state that row is in: exactly-once enqueue, the caller picks a new key to
-- run the work again on purpose.
CREATE OR REPLACE FUNCTION public.durable_job_enqueue(
  p_queue text, p_kind text, p_payload jsonb DEFAULT '{}',
  p_idempotency_key text DEFAULT NULL, p_run_at timestamptz DEFAULT NULL,
  p_priority integer DEFAULT 0, p_max_attempts integer DEFAULT 5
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
          least(greatest(coalesce(p_max_attempts, 5), 1), 100))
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

-- Atomic claim: due pending rows plus running rows whose lease expired (the
-- restart recovery, inline, so a fresh worker needs no sweep first), oldest
-- due first inside the highest priority, FOR UPDATE SKIP LOCKED so competing
-- workers take disjoint rows and never wait on each other. Each claimed row
-- gets a new fencing token and its attempt is counted here.
CREATE OR REPLACE FUNCTION public.durable_job_claim(
  p_queue text, p_worker text, p_limit integer DEFAULT 1,
  p_lease_seconds integer DEFAULT 60, p_kinds text[] DEFAULT NULL
) RETURNS TABLE (id uuid, queue text, kind text, payload jsonb, idempotency_key text,
                 attempts integer, max_attempts integer, claim_token uuid,
                 lease_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.durable_job_require_worker();
  IF p_worker IS NULL OR char_length(btrim(p_worker)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'durable job: not a worker name' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT j.id
      FROM public.durable_jobs j
     WHERE j.queue = p_queue
       AND (p_kinds IS NULL OR j.kind = ANY (p_kinds))
       AND j.attempts < j.max_attempts
       AND ((j.status = 'pending' AND j.run_at <= now())
            OR (j.status = 'running' AND j.lease_expires_at <= now()))
     ORDER BY j.priority DESC, j.run_at, j.created_at
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 100)
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.durable_jobs j SET
    status = 'running', attempts = j.attempts + 1,
    lease_owner = btrim(p_worker),
    lease_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 5), 3600)),
    heartbeat_at = now(), claim_token = gen_random_uuid(), updated_at = now()
  FROM due WHERE j.id = due.id
  RETURNING j.id, j.queue, j.kind, j.payload, j.idempotency_key,
            j.attempts, j.max_attempts, j.claim_token, j.lease_expires_at;
END $$;

-- Heartbeat: only the fencing-token holder extends its own lease. False
-- means the lease was lost (expired and reclaimed); the worker must stop.
CREATE OR REPLACE FUNCTION public.durable_job_heartbeat(
  p_id uuid, p_claim_token uuid, p_lease_seconds integer DEFAULT 60
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.durable_job_require_worker();
  UPDATE public.durable_jobs SET
    lease_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 60), 5), 3600)),
    heartbeat_at = now(), updated_at = now()
  WHERE id = p_id AND status = 'running' AND claim_token = p_claim_token;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

CREATE OR REPLACE FUNCTION public.durable_job_complete(
  p_id uuid, p_claim_token uuid, p_result jsonb DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.durable_job_require_worker();
  UPDATE public.durable_jobs SET
    status = 'succeeded', result = p_result, completed_at = now(),
    lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL,
    last_error = NULL, updated_at = now()
  WHERE id = p_id AND status = 'running' AND claim_token = p_claim_token;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- Fail: exponential backoff (5s doubling per attempt, capped at 1h) plus
-- deterministic jitter, or the dead letter when attempts are exhausted or
-- the failure is not retryable. A stale token applies nothing.
CREATE OR REPLACE FUNCTION public.durable_job_fail(
  p_id uuid, p_claim_token uuid, p_error text, p_retryable boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.durable_jobs%ROWTYPE; delay_s double precision; rcpts uuid[];
BEGIN
  PERFORM public.durable_job_require_worker();
  SELECT * INTO r FROM public.durable_jobs
   WHERE id = p_id AND status = 'running' AND claim_token = p_claim_token FOR UPDATE;
  IF r.id IS NULL THEN RETURN jsonb_build_object('applied', false); END IF;
  IF NOT coalesce(p_retryable, true) OR r.attempts >= r.max_attempts THEN
    UPDATE public.durable_jobs SET
      status = 'dead', dead_at = now(), last_error = left(coalesce(p_error, 'failed'), 2000),
      lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
    WHERE id = r.id;
    PERFORM public.log_audit_write('durable_job_dead', 'durable_job', r.id::text, NULL,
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
        '/settings/job-registry', NULL, NULL, 'durable_jobs', 'title_window', interval '1 hour');
    END IF;
    RETURN jsonb_build_object('applied', true, 'status', 'dead');
  END IF;
  delay_s := least(3600, 5 * power(2, r.attempts - 1));
  delay_s := delay_s + (abs(hashtext(r.id::text || ':' || r.attempts)) % 1000) / 1000.0 * delay_s / 4;
  UPDATE public.durable_jobs SET
    status = 'pending', run_at = now() + make_interval(secs => delay_s),
    last_error = left(coalesce(p_error, 'failed'), 2000),
    lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
  WHERE id = r.id
  RETURNING run_at INTO r.run_at;
  RETURN jsonb_build_object('applied', true, 'status', 'pending', 'run_at', r.run_at,
                            'backoff_seconds', round(delay_s::numeric, 3));
END $$;

-- Restart sweep: expired leases go back to pending, exhausted ones to the
-- dead letter (a job whose every attempt crashed its worker). The claim also
-- recovers inline; this sweep makes the state visible and dead-letters the
-- exhausted rows even when no worker claims that queue again.
CREATE OR REPLACE FUNCTION public.durable_job_recover() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE requeued integer; dead integer;
BEGIN
  PERFORM public.durable_job_require_worker();
  WITH swept AS (
    UPDATE public.durable_jobs SET
      status = 'dead', dead_at = now(),
      last_error = coalesce(last_error, 'lease expired on the final attempt (worker lost)'),
      lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
    WHERE status = 'running' AND lease_expires_at <= now() AND attempts >= max_attempts
    RETURNING id)
  SELECT count(*) INTO dead FROM swept;
  WITH swept AS (
    UPDATE public.durable_jobs SET
      status = 'pending', run_at = now(),
      lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
    WHERE status = 'running' AND lease_expires_at <= now()
    RETURNING id)
  SELECT count(*) INTO requeued FROM swept;
  RETURN jsonb_build_object('requeued', requeued, 'dead', dead);
END $$;

-- Live counts per queue and status, for the worker log and the admin read.
CREATE OR REPLACE FUNCTION public.durable_job_stats() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'durable_jobs' THEN
    PERFORM public.durable_job_require_admin();
  END IF;
  RETURN coalesce((SELECT jsonb_agg(row ORDER BY row ->> 'queue', row ->> 'status') FROM (
    SELECT jsonb_build_object('queue', queue, 'status', status, 'count', count(*),
             'oldest_due_at', min(run_at) FILTER (WHERE status = 'pending')) AS row
      FROM public.durable_jobs GROUP BY queue, status) s), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.durable_job_dead_list(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.durable_job_require_admin();
  RETURN coalesce((SELECT jsonb_agg(row ORDER BY row ->> 'dead_at' DESC) FROM (
    SELECT jsonb_build_object('id', id, 'queue', queue, 'kind', kind, 'payload', payload,
             'idempotency_key', idempotency_key, 'attempts', attempts,
             'max_attempts', max_attempts, 'last_error', last_error,
             'created_at', created_at, 'dead_at', dead_at) AS row
      FROM public.durable_jobs WHERE status = 'dead'
     ORDER BY dead_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) s), '[]'::jsonb);
END $$;

-- Admin requeue of a dead row: attempts reset, due at once, reason audited.
CREATE OR REPLACE FUNCTION public.durable_job_requeue_dead(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.durable_jobs%ROWTYPE;
BEGIN
  PERFORM public.durable_job_require_admin();
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'durable job: a requeue reason is required' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.durable_jobs SET
    status = 'pending', attempts = 0, run_at = now(), dead_at = NULL,
    lease_owner = NULL, lease_expires_at = NULL, claim_token = NULL, updated_at = now()
  WHERE id = p_id AND status = 'dead'
  RETURNING * INTO r;
  IF r.id IS NULL THEN RETURN jsonb_build_object('applied', false); END IF;
  PERFORM public.log_audit_write('durable_job_requeue', 'durable_job', r.id::text, NULL,
    jsonb_build_object('queue', r.queue, 'kind', r.kind, 'reason', btrim(p_reason)),
    'Durable job dead letter requeued');
  PERFORM pg_notify('durable_jobs', r.queue);
  RETURN jsonb_build_object('applied', true, 'id', r.id, 'status', 'pending');
END $$;

-- Retention: succeeded rows older than the window are deleted; dead rows are
-- kept until an admin requeues or the window is far past (30 days minimum).
CREATE OR REPLACE FUNCTION public.durable_job_purge(p_succeeded_days integer DEFAULT 30) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.durable_job_require_worker();
  DELETE FROM public.durable_jobs
   WHERE (status = 'succeeded' AND completed_at < now() - make_interval(days => least(greatest(coalesce(p_succeeded_days, 30), 1), 3650)))
      OR (status = 'dead' AND dead_at < now() - make_interval(days => greatest(least(greatest(coalesce(p_succeeded_days, 30), 1), 3650), 30)));
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Ownership and EXECUTE, the 4298/99994 pattern: the doors run as the definer
-- role ext_guarded admits, the application role may only call them.
DO $$
DECLARE definer_role text; f text;
BEGIN
  SELECT rolname INTO definer_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'pmis_definer') ORDER BY rolname DESC LIMIT 1;
  IF definer_role IS NOT NULL THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.durable_jobs TO %I', definer_role);
    FOREACH f IN ARRAY ARRAY[
      'durable_job_require_worker()', 'durable_job_require_admin()',
      'durable_job_enqueue(text,text,jsonb,text,timestamptz,integer,integer)',
      'durable_job_claim(text,text,integer,integer,text[])',
      'durable_job_heartbeat(uuid,uuid,integer)',
      'durable_job_complete(uuid,uuid,jsonb)',
      'durable_job_fail(uuid,uuid,text,boolean)',
      'durable_job_recover()', 'durable_job_stats()',
      'durable_job_dead_list(integer)', 'durable_job_requeue_dead(uuid,text)',
      'durable_job_purge(integer)'] LOOP
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', f, definer_role);
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
          (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
      END IF;
    END LOOP;
  END IF;
END $$;

-- Data reset: queue rows are operational state (KEEP, like delivery logs).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''durable_jobs''' IN def) = 0 THEN
    IF position('''mail_outbox'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: log anchor was not found'; END IF;
    def := replace(def, '''mail_outbox'', ', '''mail_outbox'', ''durable_jobs'', ');
    EXECUTE def;
  END IF;
END $$;
