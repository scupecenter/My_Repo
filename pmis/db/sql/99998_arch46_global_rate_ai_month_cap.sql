-- ARCH46-25 (2026-12-21): a general rate limit and a monthly AI cost cap, both settings an
-- admin can raise or remove (0 = no limit), with alert/audit and refusal before exceedance.
--   rate.global_per_minute     requests per signed-in user per minute over every API route
--                              (default 1200, Settings > Security > Limits).
--   rate.global_ip_per_minute  requests per address per minute, public routes included
--                              (default 6000). Counters are the durable rate_limit_events
--                              windows (1380); a refusal is 429 + Retry-After + System Log.
--   limits.max_cost_per_month  the monthly twin of the daily AI hard cap (99987), summed
--                              from the same durable ai_calls est_cost ledger through the
--                              ai_cost_month() definer door below; 0 = unlimited.
-- Numbered 99998: verified free on main 5d72fe44 on 2026-12-21 (99992 is fk_leading_indexes
-- in #4060); sorts after 99987_ai_cost_ledger, whose est_cost column it reads. It defines one
-- definer door with its own grants, so the 9998 definer patch is not disturbed.
DO $$
DECLARE
  d text;
  d2 text;
  e text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  FOREACH e IN ARRAY ARRAY[
    E'),\n    jsonb_build_object(''key'', ''rate.global_per_minute'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 1200, ''min'', 0, ''max'', 60000))',
    E'),\n    jsonb_build_object(''key'', ''rate.global_ip_per_minute'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 6000, ''min'', 0, ''max'', 300000))'
  ] LOOP
    IF position(split_part(split_part(e, '''key'', ''', 2), '''', 1) IN d) > 0 THEN CONTINUE; END IF;
    d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
    IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
    d := d2;
  END LOOP;
  EXECUTE d;
END $$;

CREATE OR REPLACE FUNCTION public.ai_cost_month() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: a signed-in actor reads the installation-wide estimated spend and call count of
  -- this calendar month (two numbers, no per-user or per-call detail); ai_calls stays closed.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('spent', coalesce(sum(est_cost), 0), 'calls', count(*))
            FROM public.ai_calls
           WHERE created_at >= date_trunc('month', now()));
END $$;
ALTER FUNCTION public.ai_cost_month() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ai_cost_month() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ai_cost_month() TO pmis_definer;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_cost_month() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('arch46_global_rate_ai_month_cap_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('rate.global_per_minute', 'rate.global_ip_per_minute'),
          'setting', 'ops.limits', 'ai_monthly_cap', 'limits.max_cost_per_month'),
        'ARCH46-25: general rate limit and monthly AI cost cap join Settings (migration 99998).');
