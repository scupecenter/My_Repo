-- 9308_link_repoint_log_rls (review point(s) of PR #2353): row-level security on the tables of 1254_link_repoint.
-- Mirror: db/sql/9308_link_repoint_log_rls.sql (kept byte-identical to prisma/migrations/9308_link_repoint_log_rls/migration.sql).
-- Depends on 1254_link_repoint (the tables). link_repoint_log is closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE link_repoint_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE link_repoint_log FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.link_repoint_log FROM pmis_app;
  END IF;
END $$;
