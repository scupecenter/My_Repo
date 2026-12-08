-- 9311_github_tables_rls (review point(s) of PR #3102): row-level security on the tables of 4263_github_inbound.
-- Mirror: db/sql/9311_github_tables_rls.sql (kept byte-identical to prisma/migrations/9311_github_tables_rls/migration.sql).
-- Depends on 4263_github_inbound (the tables). github_repos, github_links, github_events are closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE github_repos ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_repos FORCE ROW LEVEL SECURITY;
ALTER TABLE github_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_links FORCE ROW LEVEL SECURITY;
ALTER TABLE github_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_events FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.github_repos, public.github_links, public.github_events FROM sham_app, pmis_app;
  END IF;
END $$;
