-- 1460_rate_limit_definer: the rate-limit table is reached only through five definer functions, behind row security, and joins the data-reset coverage
-- (S-4 of the security review, 2026-12-01; builds on 1380_rate_limit_store).
-- Mirror: db/sql/1460_rate_limit_definer.sql (kept identical to prisma/migrations/1460_rate_limit_definer/migration.sql).
-- Depends on 1380 (the table) and 0145 (data_reset_plan()).
--
--   1. rate_limit_events: row security on and forced, one policy for pmis_definer (the owner of the functions below); pmis_app keeps no right on the table.
--   2. Five functions, SECURITY DEFINER, owned by pmis_definer, EXECUTE revoked from PUBLIC and granted to pmis_app:
--        rl_hit(key, limit, window_ms, now_ms)    one window check and the counted attempt under one advisory lock per key; 0, or the seconds to wait
--        rl_fail_wait(key, window_ms, now_ms)     {n, last}: the failures of the key inside the window (the progressive sign-in wait reads it)
--        rl_fail(key, window_ms, now_ms)          records a failure under the same lock; keeps only the newest 999 failures of the key
--        rl_sweep(now_ms, keep_ms)                drops every row older than keep_ms (a day); returns the number deleted
--        rl_reset()                               clears the table (the test suites call it between cases; the runtime never does)
--      They read and write only rate_limit_events. No other function, table or permission changes; no limit value changes.
--   3. Data-reset coverage: rate_limit_events is KEEP (transient attempt state, no site data); data_reset_plan() is patched in place.
-- Idempotent: a second run changes nothing.

ALTER TABLE rate_limit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limit_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rate_limit_events_definer ON rate_limit_events;
CREATE POLICY rate_limit_events_definer ON rate_limit_events TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limit_events TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON rate_limit_events FROM pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION rl_hit(p_key text, p_limit integer, p_window_ms bigint, p_now_ms bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer; oldest bigint;
BEGIN
  -- grant-gate: the sign-in limiter counts attempts before any person is signed in, so there is no actor to check; it reads and writes only rate_limit_events by key, kind and time.
  PERFORM pg_advisory_xact_lock(hashtextextended('rate:' || p_key, 0));
  DELETE FROM public.rate_limit_events WHERE key = p_key AND kind = 'hit' AND at_ms <= p_now_ms - p_window_ms;
  SELECT count(*)::integer, min(at_ms) INTO n, oldest FROM public.rate_limit_events WHERE key = p_key AND kind = 'hit';
  IF n >= p_limit THEN
    RETURN greatest(1, ceil((coalesce(oldest, p_now_ms) + p_window_ms - p_now_ms) / 1000.0))::integer;
  END IF;
  INSERT INTO public.rate_limit_events (key, kind, at_ms) VALUES (p_key, 'hit', p_now_ms);
  RETURN 0;
END $$;

CREATE OR REPLACE FUNCTION rl_fail_wait(p_key text, p_window_ms bigint, p_now_ms bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('n', count(*)::integer, 'last', max(at_ms))
  FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' AND at_ms > p_now_ms - p_window_ms
$$;

CREATE OR REPLACE FUNCTION rl_fail(p_key text, p_window_ms bigint, p_now_ms bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: the sign-in limiter records a failed attempt before any person is signed in, so there is no actor to check; it writes only rate_limit_events.
  PERFORM pg_advisory_xact_lock(hashtextextended('rate:' || p_key, 0));
  DELETE FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' AND (at_ms <= p_now_ms - p_window_ms OR at_ms NOT IN (
    SELECT at_ms FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' ORDER BY at_ms DESC LIMIT 999));
  INSERT INTO public.rate_limit_events (key, kind, at_ms) VALUES (p_key, 'fail', p_now_ms);
END $$;

CREATE OR REPLACE FUNCTION rl_sweep(p_now_ms bigint, p_keep_ms bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  -- door rule (tighten only): the sweep and the reset run only inside the signed job context (via = job with a job_name); a bare session is refused.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION '%: signed job context required', 'rl_sweep' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.rate_limit_events WHERE at_ms <= p_now_ms - p_keep_ms;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION rl_reset() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- door rule (tighten only): the sweep and the reset run only inside the signed job context (via = job with a job_name); a bare session is refused.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION '%: signed job context required', 'rl_reset' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.rate_limit_events;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rl_hit(text,integer,bigint,bigint)', 'rl_fail_wait(text,bigint,bigint)', 'rl_fail(text,bigint,bigint)', 'rl_sweep(bigint,bigint)', 'rl_reset()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION rl_hit(text, integer, bigint, bigint), rl_fail_wait(text, bigint, bigint), rl_fail(text, bigint, bigint),
      rl_sweep(bigint, bigint), rl_reset() TO pmis_app;
  END IF;
END $$;

-- Data-reset coverage: KEEP, next to auth_pending. data_reset_plan() is patched in place (the 0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''rate_limit_events''' IN def) = 0 THEN
    IF position('''auth_pending'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor auth_pending was not found'; END IF;
    EXECUTE replace(def, '''auth_pending'',', '''auth_pending'', ''rate_limit_events'',');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.rate_limit_events TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('rate_limit_definer_applied', 'workflow', NULL,
        jsonb_build_object('table', 'rate_limit_events', 'doors', jsonb_build_array('rl_hit', 'rl_fail_wait', 'rl_fail', 'rl_sweep', 'rl_reset')),
        'S-4: the rate-limit table is written only through definer functions, behind row security (migration 1460).');
