-- 99987_ai_cost_ledger: the daily AI cost cap becomes a hard, durable cap.
-- Mirror: db/sql/99987_ai_cost_ledger.sql (kept identical to prisma/migrations/99987_ai_cost_ledger/migration.sql).
-- Numbered 99987 (9980 is ui_brand_constraint_cleanup on main and 9981 is
-- ai_key_clear_test_audit in #4057) so it sorts after both in lexicographic migration order.
--
-- Before: the estimated daily spend lived in one process's memory and re-zeroed on every restart
-- (and each replica counted alone), so limits.max_cost_per_day was a soft, resettable stop.
-- Now: every completed model call stamps its estimated cost on its own ai_calls audit row
-- (est_cost, written through ai_call_cost_set by the call's owner), and ai_cost_today()
-- sums today's rows and counts them behind the same definer door (the app role holds
-- nothing on ai_calls itself, so no caller may count the table directly). The API refuses a new call before it starts when the durable spend plus
-- the call's estimate would pass the cap. No new table; ai_calls stays closed to the app role
-- and is reached only through these SECURITY DEFINER doors, like ai_call_begin/ai_call_finish.

ALTER TABLE public.ai_calls
  ADD COLUMN IF NOT EXISTS est_cost numeric(18, 6) NOT NULL DEFAULT 0 CHECK (est_cost >= 0);

-- Backfill today's rows at the configured platform estimate so the cap does not under-count on
-- the upgrade day; rows from earlier days are history and stay 0 (the cap is daily).
UPDATE public.ai_calls c
   SET est_cost = ((c.request_bytes + c.response_bytes)::numeric / 4000)
                  * coalesce((SELECT (s.value -> 'platform' -> 'limits' ->> 'estimated_cost_per_1k_tokens')::numeric
                                FROM public.settings s WHERE s.key = 'ai.reader'), 0)
 WHERE c.created_at >= date_trunc('day', now())
   AND c.est_cost = 0;

CREATE OR REPLACE FUNCTION public.ai_cost_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: a signed-in actor reads the installation-wide estimated spend and call count of
  -- today (two numbers, no per-user or per-call detail); the rows themselves stay closed.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('spent', coalesce(sum(est_cost), 0), 'calls', count(*))
            FROM public.ai_calls
           WHERE created_at >= date_trunc('day', now()));
END $$;
ALTER FUNCTION public.ai_cost_today() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ai_cost_today() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ai_cost_today() TO pmis_definer;

CREATE OR REPLACE FUNCTION public.ai_call_cost_set(p_id uuid, p_cost numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  -- grant-gate: only the call's owner stamps the settled estimated cost on their own audit row,
  -- once the call has finished; the value is clamped at 0 and never lowers a stamped cost.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.ai_calls
     SET est_cost = greatest(est_cost, greatest(coalesce(p_cost, 0), 0))
   WHERE id = p_id AND user_id = a AND status IN ('ok', 'error');
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
END $$;
ALTER FUNCTION public.ai_call_cost_set(uuid, numeric) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ai_call_cost_set(uuid, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ai_call_cost_set(uuid, numeric) TO pmis_definer;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_cost_today(),
      public.ai_call_cost_set(uuid, numeric) TO pmis_app;
  END IF;
END $$;

-- One daily allowance across the three Ask doors: a Connect question is counted
-- at its own door, and the engine's answer row for that same question carries
-- cap_counted=false, so the counter below spends the allowance once per
-- question, never twice for one question answered through the bridge.
CREATE OR REPLACE FUNCTION public.ask_questions_today() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: the signed-in actor reads only their own ask_query count of today.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT count(*)::integer FROM public.system_log
          WHERE user_id = public.app_actor() AND message = 'ask_query'
            AND coalesce(context ->> 'cap_counted', 'true') <> 'false'
            AND at >= date_trunc('day', now()));
END $$;
ALTER FUNCTION public.ask_questions_today() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ask_questions_today() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ask_questions_today() TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ask_questions_today() TO pmis_app;
  END IF;
END $$;
