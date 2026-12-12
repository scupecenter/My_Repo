-- 9459_job_doors_proof: the job doors of the mail queue, the log purge and the job-run log need a signed job context (door rule).
--
-- WHY. mail_claim, mail_purge, log_purge_system_log, log_purge_security_log, job_run_start and job_run_finish were executable by the application
-- role with no check in the body: any session could claim queued mail (recipient and text), purge logs, or write job-run rows.
--
-- WHAT THIS CHANGES. Bodies are the current ones plus one guard at the top; owners, REVOKE and GRANT stay as they are (CREATE OR REPLACE keeps them).
--   mail_claim            signed job 'mail_send' (the mail worker), or a System Admin claiming one named mail (the test-mail button, p_id given).
--   mail_purge, log_purge_system_log, log_purge_security_log   signed job 'log_purge' (the purge job already opens it).
--   job_run_start, job_run_finish   signed job 'job_runs' (JobRunsService now opens it for these two calls).
-- Refusal is 42501. Mirror: db/sql/9459_job_doors_proof.sql (kept identical to prisma/migrations/9459_job_doors_proof/migration.sql).

CREATE OR REPLACE FUNCTION mail_claim(p_limit integer, p_lease_seconds integer DEFAULT 120, p_id uuid DEFAULT NULL)
  RETURNS TABLE (id uuid, kind text, to_address text, subject text, body_text text, attempts integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'mail_send' OR (p_id IS NOT NULL AND coalesce(public.app_actor_is_system_admin(), false))) THEN
    RAISE EXCEPTION 'mail claim: the signed mail_send job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  UPDATE public.mail_outbox m SET status = 'sending', attempts = m.attempts + 1,
    locked_until = clock_timestamp() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 120), 10), 900))
  WHERE m.id IN (SELECT x.id FROM public.mail_outbox x
                 WHERE (p_id IS NULL OR x.id = p_id)
                   AND ((x.status = 'queued' AND x.next_attempt_at <= clock_timestamp()) OR (x.status = 'sending' AND x.locked_until < clock_timestamp()))
                 ORDER BY x.next_attempt_at, x.created_at, x.id LIMIT least(greatest(coalesce(p_limit, 20), 1), 200) FOR UPDATE SKIP LOCKED)
  RETURNING m.id, m.kind, m.to_address, m.subject, m.body_text, m.attempts;
END $$;

CREATE OR REPLACE FUNCTION mail_purge() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE days int := greatest(coalesce((public.log_setting('mail.retention_days', '30'::jsonb) #>> '{}')::int, 30), 7); n bigint;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'log_purge') THEN
    RAISE EXCEPTION 'mail purge: the signed log_purge job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('pmis.log_purge', 'mail_outbox', true);
  DELETE FROM public.mail_outbox WHERE status IN ('sent', 'dead', 'logged', 'suppressed') AND created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION log_purge_system_log() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE days int := greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'system_log_days')::int, 365), 90); n bigint;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'log_purge') THEN
    RAISE EXCEPTION 'log purge: the signed log_purge job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('pmis.log_purge', 'system_log', true);
  DELETE FROM public.system_log WHERE at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION log_purge_security_log() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE days int := greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'security_log_days')::int, 730), 365); upto bigint; n bigint := 0; h bigint;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'log_purge') THEN
    RAISE EXCEPTION 'log purge: the signed log_purge job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pmis.log_chain.security'));
  SELECT seq, purged_through INTO h, upto FROM public.log_chain_heads WHERE log = 'security' FOR UPDATE;
  SELECT coalesce(min(c.seq) - 1, h) INTO upto FROM public.security_log_chain c JOIN public.security_log s ON s.id = c.security_id
  WHERE c.seq > (SELECT purged_through FROM public.log_chain_heads WHERE log = 'security') AND s.at >= now() - make_interval(days => days);
  IF upto <= (SELECT purged_through FROM public.log_chain_heads WHERE log = 'security') THEN RETURN 0; END IF;
  PERFORM set_config('pmis.log_purge', 'security_log', true);
  DELETE FROM public.security_log s USING public.security_log_chain c WHERE c.security_id = s.id AND c.seq <= upto;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  UPDATE public.log_chain_heads SET purged_through = upto, updated_at = clock_timestamp() WHERE log = 'security';
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION job_run_start(p_name text, p_host text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE nid uuid;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'job_runs') THEN
    RAISE EXCEPTION 'job run: the signed job_runs context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.job_runs (name, host) VALUES (p_name, left(p_host, 100)) RETURNING job_runs.id INTO nid;
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION job_run_finish(p_id uuid, p_outcome text, p_rows bigint, p_error text, p_detail jsonb DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'job_runs') THEN
    RAISE EXCEPTION 'job run: the signed job_runs context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_outcome NOT IN ('ok', 'failed', 'skipped') THEN RAISE EXCEPTION 'job run: unknown outcome' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.job_runs SET finished_at = clock_timestamp(), outcome = p_outcome, rows = p_rows, error = left(p_error, 1000),
    detail = CASE WHEN p_detail IS NULL OR length(p_detail::text) <= 4000 THEN p_detail END
  WHERE id = p_id AND outcome = 'running';
END $$;

