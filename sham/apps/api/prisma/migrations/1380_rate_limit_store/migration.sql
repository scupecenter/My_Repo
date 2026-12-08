-- 1380_rate_limit_store: the rate limiter keeps its windows in PostgreSQL instead of in the API process (S-4 of the security review, 2026-11-30).
-- Mirror: db/sql/1380_rate_limit_store.sql (kept identical to prisma/migrations/1380_rate_limit_store/migration.sql).
--
-- One small table, rate_limit_events: one row per counted attempt (kind 'hit') or failed sign-in (kind 'fail'), with the time in milliseconds.
-- The API reaches it only through five definer doors (rl_hit, rl_fail_state, rl_fail_add, rl_reset, rl_sweep): row security is on and forced, one policy for
-- pmis_definer, and pmis_app has no right on the table. Each door checks and inserts under one advisory lock per key and deletes rows older than the window
-- (and every row older than a day once a minute). It holds no personal data: the key is the same label the
-- in-memory limiter used (an address, a user id or a masked identifier). No limit value changes: the numbers stay in Settings > Security > Limits.
-- Idempotent. No permission widened (pmis_app gets less than a plain table grant would give it), nothing deleted from existing tables.

CREATE TABLE IF NOT EXISTS rate_limit_events (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key   text   NOT NULL,
  kind  text   NOT NULL CHECK (kind IN ('hit', 'fail')),
  at_ms bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limit_events_key_idx ON rate_limit_events (key, kind, at_ms);
CREATE INDEX IF NOT EXISTS rate_limit_events_at_idx ON rate_limit_events (at_ms);

-- Row security on and forced; the table is closed to pmis_app and open to the definer functions below (the 1406 pattern of the Idempotency-Key store).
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

-- rl_hit: records an attempt and says whether it is allowed. 0 when allowed, otherwise the seconds to wait. A refused attempt is not recorded.
CREATE OR REPLACE FUNCTION rl_hit(p_key text, p_now bigint, p_window_ms bigint, p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int; oldest bigint;
BEGIN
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
CREATE OR REPLACE FUNCTION rl_fail_state(p_key text, p_now bigint, p_window_ms bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('n', count(*)::int, 'last', max(at_ms))
    FROM public.rate_limit_events WHERE key = p_key AND kind = 'fail' AND at_ms > p_now - p_window_ms
$$;

-- rl_fail_add: records a failure; at most the last 1000 failures of a key are kept.
CREATE OR REPLACE FUNCTION rl_fail_add(p_key text, p_now bigint, p_window_ms bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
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
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM public.rate_limit_events
$$;
CREATE OR REPLACE FUNCTION rl_sweep(p_now bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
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
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage: KEEP (transient request state, no site data), next to auth_pending. data_reset_plan() is patched in place, never redefined.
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
