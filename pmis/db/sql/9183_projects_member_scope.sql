-- 9183_projects_member_scope (review item P-M11, RLS side): a project is visible only to its members.
--
-- WHY. projects had row-level security on and forced, but its read policy was USING (true): any signed-in user, and
-- any query the app role could run, read every project (code and names). The multi-project slice (7222) made the
-- project an access scope with its own membership table, so the read rule has to follow it.
--
-- WHAT THIS CHANGES. Nothing a person can do changes: the project picker, the switcher and the portfolio roll-up
-- read projects only through SECURITY DEFINER functions (owner pmis_definer, BYPASSRLS), which still see every row.
--   1. projects_read now lets the app role see a project only when the caller is a System Admin or a member of it
--      (project_members, whose own policy shows a user only their own rows). The seed path keeps full access.
--   2. app_grants.sql narrows the app role on both tables: REVOKE INSERT, UPDATE, DELETE, TRUNCATE from pmis_app.
-- Additive and safe to repeat. Mirror: db/sql/9183_projects_member_scope.sql (kept identical to prisma/migrations/9183_projects_member_scope/migration.sql).

DROP POLICY IF EXISTS projects_read ON public.projects;
CREATE POLICY projects_read ON public.projects FOR SELECT
  USING (
    public.app_is_seeding()
    OR public.app_actor_is_system_admin()
    OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = projects.id AND m.user_id = public.app_actor())
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.projects FROM pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.projects FROM sham_app; END IF;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.project_members FROM pmis_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.project_members FROM sham_app; END IF;
  END IF;
END $$;
