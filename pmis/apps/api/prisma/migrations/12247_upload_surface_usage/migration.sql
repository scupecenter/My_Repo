-- 12247_upload_surface_usage (file protection item 5, Ahmed 2026-12-16; audit decision 335): the
-- per-surface upload rate and daily quota of 12245 stop living in the API process. They move into
-- the durable rate-limit store of 1380 (rate_limit_events, reached only through definer doors), so
-- a restart does not forget them and every API process shares one allowance per person per surface.
-- Mirror: db/sql/12247_upload_surface_usage.sql (kept identical).
--
-- What changes: rate_limit_events grows a bytes column (0 for every older kind), and one new door,
-- rl_upload_hit, checks and records an upload atomically under the same per-key advisory lock as
-- rl_hit: the sliding one-minute rate (rows inside the window) and the daily quota (sum of bytes
-- since the UTC day start) in one call. A refused upload is not recorded, so retrying does not
-- spend the allowance. Rows older than the day start are dropped for the key; rl_sweep already
-- drops everything older than a day, which never touches today's quota rows.
-- No new table, no permission key, no role, no limit value changes: the numbers stay in
-- Settings > Data > Files and exports limits (files.limits, 12245). Row security and the closed
-- table of 1380 are unchanged; pmis_app reaches the store only through the doors.

ALTER TABLE public.rate_limit_events ADD COLUMN IF NOT EXISTS bytes bigint NOT NULL DEFAULT 0;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rate_limit_events_bytes_nonnegative') THEN
    ALTER TABLE public.rate_limit_events
      ADD CONSTRAINT rate_limit_events_bytes_nonnegative CHECK (bytes >= 0);
  END IF;
END $$;

-- rl_upload_hit: records one upload of p_bytes under p_key ('upload:<surface>:<user id>') when the
-- rate (p_limit uploads inside p_window_ms) and the quota (p_quota_bytes since p_day_start_ms)
-- both allow it, and answers jsonb {allowed, reason, retry_after, rate_remaining,
-- quota_remaining_bytes}. A limit of 0 disables that half. Refusals record nothing.
CREATE OR REPLACE FUNCTION rl_upload_hit(
  p_key text, p_now bigint, p_window_ms bigint, p_limit integer,
  p_bytes bigint, p_quota_bytes bigint, p_day_start_ms bigint
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int; oldest bigint; used bigint;
BEGIN
  IF p_key IS NULL OR length(p_key) NOT BETWEEN 1 AND 400
     OR p_window_ms NOT BETWEEN 1 AND 86400000 OR p_limit < 0
     OR p_bytes < 0 OR p_quota_bytes < 0 OR p_day_start_ms > p_now THEN
    RAISE EXCEPTION 'rl_upload_hit: bad arguments' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rate:' || p_key, 0));
  DELETE FROM public.rate_limit_events WHERE key = p_key AND kind = 'hit' AND at_ms < p_day_start_ms;
  SELECT count(*) FILTER (WHERE at_ms > p_now - p_window_ms)::int,
         min(at_ms) FILTER (WHERE at_ms > p_now - p_window_ms),
         coalesce(sum(bytes), 0)
    INTO n, oldest, used
    FROM public.rate_limit_events WHERE key = p_key AND kind = 'hit';
  IF p_limit > 0 AND n >= p_limit THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'rate_limited',
      'retry_after', greatest(1, ceil((coalesce(oldest, p_now) + p_window_ms - p_now) / 1000.0)::int),
      'rate_remaining', 0,
      'quota_remaining_bytes', CASE WHEN p_quota_bytes > 0 THEN greatest(0, p_quota_bytes - used) ELSE NULL END);
  END IF;
  IF p_quota_bytes > 0 AND used + p_bytes > p_quota_bytes THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'upload_quota_exceeded',
      'retry_after', greatest(60, ceil((p_day_start_ms + 86400000 - p_now) / 1000.0)::int),
      'rate_remaining', CASE WHEN p_limit > 0 THEN greatest(0, p_limit - n) ELSE NULL END,
      'quota_remaining_bytes', greatest(0, p_quota_bytes - used));
  END IF;
  INSERT INTO public.rate_limit_events (key, kind, at_ms, bytes) VALUES (p_key, 'hit', p_now, p_bytes);
  RETURN jsonb_build_object('allowed', true, 'reason', NULL, 'retry_after', 0,
    'rate_remaining', CASE WHEN p_limit > 0 THEN p_limit - n - 1 ELSE NULL END,
    'quota_remaining_bytes', CASE WHEN p_quota_bytes > 0 THEN p_quota_bytes - used - p_bytes ELSE NULL END);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rl_upload_hit(text,bigint,bigint,integer,bigint,bigint,bigint)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    END IF;
  END LOOP;
END $$;
