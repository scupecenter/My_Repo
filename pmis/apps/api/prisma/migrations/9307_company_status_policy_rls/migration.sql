-- 9307_company_status_policy_rls (review point(s) of PR #645): row-level security on the tables of 880_company_status_policy.
-- Mirror: db/sql/9307_company_status_policy_rls.sql (kept byte-identical to prisma/migrations/9307_company_status_policy_rls/migration.sql).
-- Depends on 880_company_status_policy (the tables). company_status_policy is closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE company_status_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_status_policy FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.company_status_policy FROM pmis_app;
  END IF;
END $$;
