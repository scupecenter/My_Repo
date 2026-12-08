-- 1460_rate_limit_definer (recut on the 1380 signatures of main): tighten only, no new function and no grant change.
--   1. Door rule: rl_reset and rl_sweep run only inside the signed job context (via = job with a job_name); a bare session is refused.
--      The API signs the context (rate_limit_reset / rate_limit_sweep through applyContext(jobContext(...)) in RateLimiter).
--   2. Grant-gate reasons on rl_hit and rl_fail_add: pre-login counters, EXECUTE stays granted to the application role.
-- The five bodies are the 1380 bodies with exactly these additions; ownership, REVOKE/GRANT and the data-reset coverage of 1380 are unchanged.
-- Mirror: db/sql/1460_rate_limit_definer.sql (kept identical to prisma/migrations/1460_rate_limit_definer/migration.sql).

CREATE OR REPLACE FUNCTION rl_hit(p_key text, p_now bigint, p_window_ms bigint, p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int; oldest bigint;
BEGIN
  -- grant-gate (1460): the sign-in limiter counts attempts before any person is signed in, so there is no actor to check; it reads and writes only rate_limit_events by key, kind and time.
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

-- rl_fail_state: how many failures of a key are inside the window and when the last one was. Writes nothing.

-- grant-gate (1460): read-only counter of the pre-login failures; there is no actor to check.
CREATE OR REPLACE FUNCTION rl_fail_state(p_key text, p_now bigint, p_window_ms bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('n', count(*)::int, 'last', max(at_ms))
    FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' AND at_ms > p_now - p_window_ms
$$;

-- rl_fail_add: records a failure; at most the last 1000 failures of a key are kept.

CREATE OR REPLACE FUNCTION rl_fail_add(p_key text, p_now bigint, p_window_ms bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate (1460): records a failed attempt before any person is signed in, so there is no actor to check; it writes only rate_limit_events.
  IF p_key IS NULL OR length(p_key) NOT BETWEEN 1 AND 400 OR p_window_ms NOT BETWEEN 1 AND 86400000 THEN
    RAISE EXCEPTION 'rl_fail_add: bad arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rate:' || p_key, 0));
  DELETE FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' AND (at_ms <= p_now - p_window_ms OR id NOT IN (
    SELECT id FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' ORDER BY at_ms DESC, id DESC LIMIT 999));
  INSERT INTO public.rate_limit_events (key, kind, at_ms) VALUES (p_key, 'fail', p_now);
END $$;

-- rl_reset: forgets every window (tests and the data reset use it). rl_sweep: drops every row older than a day.

CREATE OR REPLACE FUNCTION rl_reset() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- door rule (1460, tighten only): runs only inside the signed job context (via = job with a job_name); a bare session is refused.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'rl_reset: signed job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.rate_limit_events;
END $$;

CREATE OR REPLACE FUNCTION rl_sweep(p_now bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  -- door rule (1460, tighten only): runs only inside the signed job context (via = job with a job_name); a bare session is refused.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'rl_sweep: signed job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.rate_limit_events WHERE at_ms <= p_now - 86400000;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rl_hit(text,bigint,bigint,integer)', 'rl_fail_state(text,bigint,bigint)', 'rl_fail_add(text,bigint,bigint)', 'rl_reset()', 'rl_sweep(bigint)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('rate_limit_doors_applied', 'workflow', NULL,
        jsonb_build_object('table', 'rate_limit_events', 'doors', jsonb_build_array('rl_reset', 'rl_sweep')),
        'Door rule (tighten only): rl_reset and rl_sweep run only inside the signed job context; rl_hit and rl_fail_add carry grant-gate reasons (migration 1460).');
