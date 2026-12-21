-- 9576_integration_automation (contract 0.15.9576, ERP linkage PR-A part 8): the scheduler and the retries.
-- Mirror: db/sql/9576_integration_automation.sql (kept byte-identical).
--
-- One entrypoint, integration_tick(), called by the API cron every minute while sync.scheduler.enabled is on:
--   1. schedule: a link whose schedule jsonb names kind + every_minutes gets a queued run when the last run of that
--      kind is older than the interval;
--   2. queued runs are claimed running (skip-locked) and returned for the worker;
--   3. dead-letter auto-requeue per the link's dlq policy (requeue interval_hours, cap); integration_deliveries
--      gains a requeues counter so the cap holds across both the admin door and the auto path;
--   4. the inbound retry sweep of 4084 and the outbox retention purge of 9572 run with the same tick;
--   5. integration_credentials_expiring() lists the identities and inbound keys inside the warn window
--      (integrations.global identity_expiry.warn_days, default 14); the API turns the list into the alert.
-- Additive, SAFE TO REPEAT.

ALTER TABLE public.integration_deliveries ADD COLUMN IF NOT EXISTS requeues integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.integration_run_claim(p_limit integer) RETURNS TABLE (id uuid, link_id uuid, kind text, batch_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- signed job context (the 9485/4296 shape): the integration_tick job is the only caller.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_tick' THEN
    RAISE EXCEPTION 'permission denied: integration_run_claim runs only as the signed integration_tick job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT r.id FROM public.integration_runs r JOIN public.integration_links l ON l.id = r.link_id
     WHERE r.status = 'queued' AND l.enabled AND l.archived_at IS NULL
     ORDER BY r.created_at LIMIT least(greatest(coalesce(p_limit, 5), 1), 20) FOR UPDATE OF r SKIP LOCKED)
  UPDATE public.integration_runs r SET status = 'running', started_at = now() FROM due WHERE r.id = due.id
  RETURNING r.id, r.link_id, r.kind, r.batch_id;
END $$;

-- The requeue door (9574) bumps the counter so the dlq cap covers manual and automatic requeues alike.
CREATE OR REPLACE FUNCTION public.admin_integration_requeue(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_deliveries%ROWTYPE;
BEGIN
  IF a IS NOT NULL AND NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO cur FROM public.integration_deliveries WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.status <> 'dead' THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_deliveries SET status = 'queued', attempts = 0, requeues = requeues + 1, next_attempt_at = now(), last_error = NULL WHERE id = p_id;
  IF a IS NOT NULL THEN
    PERFORM public.log_audit_write('integration_delivery_requeued', 'integration_delivery', p_id::text, to_jsonb(cur),
      to_jsonb((SELECT v FROM public.integration_deliveries v WHERE v.id = p_id)), btrim(coalesce(p_reason, 'requeue')));
  END IF;
  RETURN jsonb_build_object('id', p_id, 'status', 'queued');
END $$;

CREATE OR REPLACE FUNCTION public.integration_schedule_due() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l record; n int := 0; every int; k text;
BEGIN
  -- signed job context (the 9485/4296 shape): the integration_tick job is the only caller.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_tick' THEN
    RAISE EXCEPTION 'permission denied: integration_schedule_due runs only as the signed integration_tick job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR l IN SELECT * FROM public.integration_links WHERE enabled AND archived_at IS NULL AND schedule ? 'every_minutes' LOOP
    every := greatest(coalesce((l.schedule ->> 'every_minutes')::int, 0), 5);
    k := coalesce(l.schedule ->> 'kind', 'pull');
    IF k <> ALL (ARRAY['pull', 'push', 'reconciliation', 'health']) THEN CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.integration_runs r WHERE r.link_id = l.id AND r.kind = k
        AND r.created_at > now() - make_interval(mins => every))
       AND NOT EXISTS (SELECT 1 FROM public.integration_runs r WHERE r.link_id = l.id AND r.status IN ('queued', 'running')) THEN
      INSERT INTO public.integration_runs (link_id, kind, status) VALUES (l.id, k, 'queued');
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.integration_dlq_requeue_due() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l record; n int := 0; c int; hrs int; cap int;
BEGIN
  -- signed job context (the 9485/4296 shape): the integration_tick job is the only caller.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_tick' THEN
    RAISE EXCEPTION 'permission denied: integration_dlq_requeue_due runs only as the signed integration_tick job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR l IN SELECT * FROM public.integration_links WHERE enabled AND archived_at IS NULL
      AND coalesce(dlq ->> 'requeue', 'never') <> 'never' LOOP
    hrs := greatest(coalesce((l.dlq ->> 'interval_hours')::int, 24), 1);
    cap := greatest(coalesce((l.dlq ->> 'cap')::int, 3), 0);
    WITH picked AS (
      SELECT v.id FROM public.integration_deliveries v
      WHERE v.link_id = l.id AND v.status = 'dead' AND v.requeues < cap
        AND v.created_at < now() - make_interval(hours => hrs)
      ORDER BY v.created_at LIMIT 100 FOR UPDATE SKIP LOCKED)
    UPDATE public.integration_deliveries v SET status = 'queued', attempts = 0, requeues = requeues + 1,
      next_attempt_at = now(), last_error = NULL FROM picked WHERE v.id = picked.id;
    GET DIAGNOSTICS c = ROW_COUNT;
    n := n + c;
  END LOOP;
  RETURN n;
END $$;

-- Credentials inside the warn window (identities of 9569 and inbound keys of 4084), for the expiry alert.
CREATE OR REPLACE FUNCTION public.integration_credentials_expiring() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE warn int := coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'identity_expiry' ->> 'warn_days')::int, 14);
BEGIN
  RETURN jsonb_build_object(
    'warn_days', warn,
    'identities', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'link_id', i.link_id, 'label', i.label, 'expires_at', i.expires_at) ORDER BY i.expires_at)
      FROM public.integration_identities i WHERE i.revoked_at IS NULL AND i.expires_at IS NOT NULL
        AND i.expires_at < now() + make_interval(days => warn)), '[]'),
    'inbound_keys', coalesce((SELECT jsonb_agg(jsonb_build_object('key_id', k.key_id, 'source_id', k.source_id,
        'expires_at', k.expires_at) ORDER BY k.expires_at)
      FROM public.inbound_keys k WHERE k.status = 'active' AND k.expires_at IS NOT NULL
        AND k.expires_at < now() + make_interval(days => warn)), '[]'));
END $$;

-- The one scheduler call. Everything is off while the global scheduler switch is off (default).
CREATE OR REPLACE FUNCTION public.integration_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE on_switch boolean; sched int := 0; dlq int := 0; purged int := 0; inbound int := 0; claimed jsonb := '[]'::jsonb;
BEGIN
  on_switch := coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'sync' ->> 'scheduler_enabled')::boolean, false);
  IF NOT on_switch THEN RETURN jsonb_build_object('enabled', false); END IF;
  sched := public.integration_schedule_due();
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'link_id', c.link_id, 'kind', c.kind, 'batch_id', c.batch_id)), '[]')
    INTO claimed FROM public.integration_run_claim(10) c;
  dlq := public.integration_dlq_requeue_due();
  inbound := public.inbound_retry_due(50);
  purged := public.integration_outbox_purge();
  RETURN jsonb_build_object('enabled', true, 'scheduled', sched, 'claimed', claimed, 'dlq_requeued', dlq,
    'inbound_retried', inbound, 'outbox_purged', purged);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_run_claim(integer)', 'admin_integration_requeue(uuid,text)', 'integration_schedule_due()',
    'integration_dlq_requeue_due()', 'integration_credentials_expiring()', 'integration_tick()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_run_claim(integer)', 'admin_integration_requeue(uuid,text)', 'integration_schedule_due()',
      'integration_dlq_requeue_due()', 'integration_credentials_expiring()', 'integration_tick()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
