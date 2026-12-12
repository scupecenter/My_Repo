-- 9458_rate_limit_door_proof: the rate-limit store doors need a signed 'rate_limit' context (door rule).
--
-- WHY. rl_hit, rl_fail_state, rl_fail_add, rl_reset and rl_sweep were executable by the application role with no check in the body: any session could
-- delete every rate-limit window (rl_reset clears the brute-force counters) or fill another key's window.
--
-- WHAT THIS CHANGES. Bodies are the current ones plus one guard at the top. The two LANGUAGE sql doors (rl_fail_state, rl_reset) become plpgsql with
-- the same result. Refusal is 42501 unless the transaction's signed context (app_begin, 0069) names the job 'rate_limit'; RateLimiter opens it for each call.
-- Owners, REVOKE and GRANT stay as they are (CREATE OR REPLACE keeps them). Mirror: db/sql/9458_rate_limit_door_proof.sql (kept identical to
-- prisma/migrations/9458_rate_limit_door_proof/migration.sql).

CREATE OR REPLACE FUNCTION rl_hit(p_key text, p_now bigint, p_window_ms bigint, p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int; oldest bigint;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'rate_limit') THEN
    RAISE EXCEPTION 'rate limit store: the signed rate_limit context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_key IS NULL OR length(p_key) NOT BETWEEN 1 AND 400 OR p_window_ms NOT BETWEEN 1 AND 86400000 OR p_limit < 0 THEN
    RAISE EXCEPTION 'rl_hit: bad arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rate:' || p_key, 0));
  DELETE FROM public.rate_limit_events WHERE key = p_key AND kind = 'hit' AND at_ms <= p_now - p_window_ms;
  SELECT count(*)::int, min(at_ms) INTO n, oldest FROM public.rate_limit_events WHERE key = p_key AND kind = 'hit';
  IF n >= p_limit THEN
    RETURN greatest(1, ceil((coalesce(oldest, p_now) + p_window_ms - p_now) / 1000.0)::int);
  END IF;
  INSERT INTO public.rate_limit_events (key, kind, at_ms) VALUES (p_key, 'hit', p_now);
  RETURN 0;
END $$;

CREATE OR REPLACE FUNCTION rl_fail_add(p_key text, p_now bigint, p_window_ms bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'rate_limit') THEN
    RAISE EXCEPTION 'rate limit store: the signed rate_limit context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_key IS NULL OR length(p_key) NOT BETWEEN 1 AND 400 OR p_window_ms NOT BETWEEN 1 AND 86400000 THEN
    RAISE EXCEPTION 'rl_fail_add: bad arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rate:' || p_key, 0));
  DELETE FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' AND (at_ms <= p_now - p_window_ms OR id NOT IN (
    SELECT id FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' ORDER BY at_ms DESC, id DESC LIMIT 999));
  INSERT INTO public.rate_limit_events (key, kind, at_ms) VALUES (p_key, 'fail', p_now);
END $$;

CREATE OR REPLACE FUNCTION rl_sweep(p_now bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'rate_limit') THEN
    RAISE EXCEPTION 'rate limit store: the signed rate_limit context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.rate_limit_events WHERE at_ms <= p_now - 86400000;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION rl_fail_state(p_key text, p_now bigint, p_window_ms bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'rate_limit') THEN
    RAISE EXCEPTION 'rate limit store: the signed rate_limit context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('n', count(*)::int, 'last', max(at_ms))
            FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' AND at_ms > p_now - p_window_ms);
END $$;

CREATE OR REPLACE FUNCTION rl_reset() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'rate_limit') THEN
    RAISE EXCEPTION 'rate limit store: the signed rate_limit context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.rate_limit_events;
END $$;
