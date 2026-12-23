-- 9993_ai_cost_durable_meter (security slice items 22-34, item 25 AI daily cost cap):
-- the daily estimated-cost meter is durable. Each finished AI call stores its
-- estimated cost on its own ai_calls audit row (estimated_cost), and the gate
-- reads the UTC day's sum through ai_cost_today() instead of an in-process
-- counter, so restarting the API (or running a second instance) never
-- re-zeroes the day and the soft stop keeps its memory. Rows without a stored
-- cost (other features, calls from before this migration) are estimated from
-- their audited byte counts at the caller-supplied current price, the same
-- bytes/4-tokens formula the API uses. The cap itself stays a Settings value
-- (ai platform limits.max_cost_per_day; 0 removes it, an admin raises it in
-- Settings > AI); nothing here hard-codes a limit. Mirror:
-- apps/api/prisma/migrations/9993_ai_cost_durable_meter/migration.sql
-- (byte-identical). Lexicographic order: 9993 sorts after 1661 (ai_calls) and
-- 9979 (FORCE RLS) and before 9997/9998, whose policy/definer sweeps then also
-- cover these doors on a fresh database; both doors already carry the actor
-- check and pinned search_path those sweeps require.

ALTER TABLE public.ai_calls
  ADD COLUMN IF NOT EXISTS estimated_cost numeric(14,6) NOT NULL DEFAULT 0
  CHECK (estimated_cost >= 0);
COMMENT ON COLUMN public.ai_calls.estimated_cost IS
  'AI foundation (9993): the estimated cost of this call as recorded by the API when the call finished (registry price or the configured per-1k estimate). 0 = not recorded; ai_cost_today() then estimates from the byte counts.';

-- No DEFAULT on the price argument: main 99987 adds ai_cost_today() with no
-- argument, and a defaulted numeric would make the no-argument call ambiguous.
-- The durable spent-today reading of the UTC day: stored costs where recorded,
-- byte-count estimates elsewhere; running rows count their request bytes so a
-- concurrent instance already sees in-flight spend. Refused rows never ran a
-- model and are excluded.
CREATE OR REPLACE FUNCTION public.ai_cost_today(p_fallback_per_1k numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := (now() AT TIME ZONE 'UTC')::date;
  per1k numeric := greatest(coalesce(p_fallback_per_1k, 0), 0);
  total numeric; n bigint;
BEGIN
  -- grant-gate: a signed-in actor or a signed job context; the reading is the
  -- installation-wide day total the platform gate soft-stops on, no row data.
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'ai cost meter requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(sum(CASE WHEN c.estimated_cost > 0 THEN c.estimated_cost
                           ELSE (c.request_bytes + c.response_bytes)::numeric / 4000 * per1k END), 0),
         count(*)
    INTO total, n
    FROM public.ai_calls c
   WHERE c.created_at >= d::timestamp AT TIME ZONE 'UTC'
     AND c.created_at < (d + 1)::timestamp AT TIME ZONE 'UTC'
     AND c.status IN ('ok', 'running', 'error');
  RETURN jsonb_build_object('day', d::text, 'calls', n, 'spent', total, 'durable', true);
END $$;

-- One finished call records its estimated cost on its own audit row. Only the
-- call's owner, only upward (a replay or a second recorder never lowers it).
CREATE OR REPLACE FUNCTION public.ai_call_record_cost(p_id uuid, p_cost numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  -- grant-gate: signed-in actor, and the UPDATE below is bound to the caller's
  -- own ai_calls row.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_cost IS NULL OR p_cost < 0 OR p_cost > 1000000 THEN
    PERFORM public.wfe_err1('/estimated_cost', 'invalid', 'The estimated cost is a number from 0 to 1000000.');
  END IF;
  UPDATE public.ai_calls
     SET estimated_cost = greatest(estimated_cost, round(p_cost, 6))
   WHERE id = p_id AND user_id = a AND status IN ('ok', 'error');
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

ALTER FUNCTION public.ai_cost_today(numeric) OWNER TO pmis_definer;
ALTER FUNCTION public.ai_call_record_cost(uuid, numeric) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ai_cost_today(numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ai_call_record_cost(uuid, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ai_cost_today(numeric) TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.ai_call_record_cost(uuid, numeric) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_cost_today(numeric),
      public.ai_call_record_cost(uuid, numeric) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_cost_today(numeric),
      public.ai_call_record_cost(uuid, numeric) TO sham_app;
  END IF;
END $$;
