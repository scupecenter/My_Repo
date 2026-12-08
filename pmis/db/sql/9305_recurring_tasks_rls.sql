-- 9305_recurring_tasks_rls (review point(s) of PR #3098): row-level security on the tables of 4265_recurring_tasks.
-- Mirror: db/sql/9305_recurring_tasks_rls.sql (kept byte-identical to prisma/migrations/9305_recurring_tasks_rls/migration.sql).
-- Depends on 4265_recurring_tasks (the tables). recurring_tasks is closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE recurring_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_tasks FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.recurring_tasks FROM sham_app, pmis_app;
  END IF;
END $$;
