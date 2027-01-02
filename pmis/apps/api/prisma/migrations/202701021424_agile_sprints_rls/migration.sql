-- 202701021424_agile_sprints_rls (review point(s) of PR #3326): row-level security on the tables of 202701021423_agile_sprints.
-- Mirror: db/sql/202701021424_agile_sprints_rls.sql (kept byte-identical to prisma/migrations/202701021424_agile_sprints_rls/migration.sql).
-- Depends on 202701021423_agile_sprints (the tables). agile_sprints, agile_sprint_items, agile_sprint_events are closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by sham_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE agile_sprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE agile_sprints FORCE ROW LEVEL SECURITY;
ALTER TABLE agile_sprint_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE agile_sprint_items FORCE ROW LEVEL SECURITY;
ALTER TABLE agile_sprint_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE agile_sprint_events FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.agile_sprints, public.agile_sprint_items, public.agile_sprint_events FROM sham_app;
  END IF;
END $$;
