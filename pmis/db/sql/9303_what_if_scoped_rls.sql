-- 9303_what_if_scoped_rls (review point(s) of PR #1933): row-level security on the tables of 2681_what_if_scenarios.
-- Mirror: db/sql/9303_what_if_scoped_rls.sql (kept byte-identical to prisma/migrations/9303_what_if_scoped_rls/migration.sql).
-- Depends on 2681_what_if_scenarios (the tables). what_if_scenarios, what_if_adjustments are closed to the application role (REVOKE ALL, repeated below and in app_grants.sql) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security stays ENABLED and FORCED (it already was, from 2681) and the read policies are scoped below.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE what_if_scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE what_if_scenarios FORCE ROW LEVEL SECURITY;
ALTER TABLE what_if_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE what_if_adjustments FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.what_if_scenarios, public.what_if_adjustments FROM pmis_app;
  END IF;
END $$;

-- V2-17: the USING (true) read policies are replaced by scoped ones, so a future grant of SELECT to the application role shows a caller only the scenarios of
-- their own regions (the same test as sites: app_ctx_rset() holds the regions of the session, -1 = all regions; a scenario without a region is for all-region callers).
-- Adjustments follow their scenario. The doors (what_if_scenario_*, SECURITY DEFINER, owner pmis_definer) bypass row security and apply their own check as before.
DROP POLICY IF EXISTS rls_select ON public.what_if_scenarios;
CREATE POLICY rls_select ON public.what_if_scenarios FOR SELECT USING (COALESCE((SELECT app_ctx_rset()) && ARRAY[region_id, -1], false));
DROP POLICY IF EXISTS rls_select ON public.what_if_adjustments;
CREATE POLICY rls_select ON public.what_if_adjustments FOR SELECT USING (EXISTS (SELECT 1 FROM public.what_if_scenarios s WHERE s.id = what_if_adjustments.scenario_id));
