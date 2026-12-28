-- 12926_arc_perf_census
-- Mirror: db/sql/12926_arc_perf_census.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- ARC-23: trigger census + recorded budget runs. Enforcement itself lives
-- in tools/perf/check-perf-budgets.mjs and only binds once a baseline from
-- 10 main runs is recorded (named blocker until those runs exist).
CREATE TABLE IF NOT EXISTS public.perf_budget_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ref text NOT NULL DEFAULT '',
  mode text NOT NULL DEFAULT 'warn', bundle_gzip_bytes bigint, lcp_ms numeric,
  regression_pct numeric, verdict text NOT NULL DEFAULT 'warn',
  created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.perf_budget_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.perf_budget_runs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='perf_budget_runs' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.perf_budget_runs FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.perf_budget_runs FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.perf_trigger_census_json()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(x ORDER BY x.triggers DESC),'[]'::jsonb)) FROM (
    SELECT c.relname AS table_name, c.relkind, count(t.oid)::int AS triggers
      FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
      LEFT JOIN pg_trigger t ON t.tgrelid=c.oid AND NOT t.tgisinternal
     WHERE ns.nspname='public' AND c.relkind IN ('r','p')
     GROUP BY c.relname,c.relkind HAVING count(t.oid)>0) x $$;
CREATE OR REPLACE FUNCTION public.perf_budget_run_record(p_ref text,p_mode text,p_bundle bigint,p_lcp numeric,p_regression numeric,p_verdict text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.perf_budget_runs;
BEGIN
  INSERT INTO public.perf_budget_runs(ref,mode,bundle_gzip_bytes,lcp_ms,regression_pct,verdict)
  VALUES (coalesce(p_ref,''),coalesce(p_mode,'warn'),p_bundle,p_lcp,p_regression,coalesce(p_verdict,'warn'))
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;
DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['perf_trigger_census_json()','perf_budget_run_record(text,text,bigint,numeric,numeric,text)'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

