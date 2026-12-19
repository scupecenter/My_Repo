-- 9395_portfolio_rollup_partial (P-03): the portfolio rollup says when it is partial. portfolio_rollup_run() keeps its signature and its scope rule
-- (the caller's regions from wf_actor_regions('dashboard', 'view'), never the argument; aligned to main 2640) and adds two keys to its result: partial (true when at least one active,
-- not cancelled site is left out of the figures, because it lies in a region the caller may not view or in a project the caller is not a member of) and
-- excluded = {sites, regions}: counts only, no names, codes or figures of what is left out. Additive: CREATE OR REPLACE, same signature and owner.
-- Grants, declared: EXECUTE re-asserted to pmis_definer and pmis_app (as in 2640) and added, role-guarded, to sham_app and sham_definer
-- (rename alignment); SELECT on public.sites re-asserted and on public.project_members added for pmis_definer/sham_definer, because the
-- excluded count reads membership directly (table-guarded). No table or permission-key change. 2640 is not edited.
-- Mirror pair: prisma migration 9395_portfolio_rollup_partial and db/sql copy, byte-identical.

CREATE OR REPLACE FUNCTION portfolio_rollup_run(p_ref date DEFAULT NULL, p_scope integer[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE scope_ integer[]; out_ jsonb; seen integer; total integer; ex_regions integer;
BEGIN
  -- The region scope comes from the caller's own rights (module dashboard, view), never from the argument; p_scope is kept for the signature only and ignored (NULL = every region would otherwise be one call away for pmis_app).
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'portfolio: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  scope_ := public.wf_actor_regions('dashboard', 'view');
  IF scope_ IS NOT NULL AND cardinality(scope_) = 0 THEN RAISE EXCEPTION 'portfolio: you cannot view the dashboard' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.dash_build_cal();
  PERFORM public.dash_build_facts(coalesce(p_ref, current_date), scope_, NULL, NULL, NULL);
  out_ := public.portfolio_rollup(p_ref);
  SELECT coalesce(sum((p ->> 'sites')::integer), 0) INTO seen FROM jsonb_array_elements(out_ -> 'projects') p;
  SELECT count(*) INTO total FROM public.sites s WHERE s.is_active AND s.overall_status <> 'cancelled';
  SELECT count(DISTINCT s.region_id) INTO ex_regions FROM public.sites s
   WHERE s.is_active AND s.overall_status <> 'cancelled'
     AND ((scope_ IS NOT NULL AND NOT (s.region_id = ANY (scope_)))
          OR (s.project_id IS NOT NULL AND NOT public.app_actor_is_system_admin()
              AND NOT EXISTS (SELECT 1 FROM public.project_members m
                               WHERE m.project_id = s.project_id AND m.user_id = public.app_actor())));
  RETURN out_ || jsonb_build_object('partial', total > seen,
    'excluded', jsonb_build_object('sites', greatest(total - seen, 0), 'regions', ex_regions));
END
$$;

DO $$
BEGIN
  ALTER FUNCTION portfolio_rollup_run(date, integer[]) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION portfolio_rollup_run(date, integer[]) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION portfolio_rollup_run(date, integer[]) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION portfolio_rollup_run(date, integer[]) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION portfolio_rollup_run(date, integer[]) TO sham_app;
  END IF;
  IF to_regclass('public.sites') IS NOT NULL AND to_regclass('public.project_members') IS NOT NULL THEN
    GRANT SELECT ON public.sites, public.project_members TO pmis_definer;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      GRANT SELECT ON public.sites, public.project_members TO sham_definer;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION portfolio_rollup_run(date, integer[]) TO sham_definer;
  END IF;
END $$;
