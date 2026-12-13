-- 9432_project_isolation (Multi Project, the isolation slice): a person sees and writes the rows of a project only as a member of it.
-- Mirror: db/sql/9432_project_isolation.sql (kept identical to prisma/migrations/9432_project_isolation/migration.sql).
--
-- OFF BY DEFAULT. Nothing changes until a System Admin turns on Settings > Screens > Projects > "Isolate each project in the
-- database" (setting multi_project.config, keys enabled and isolation, migration 9445). While it is off every policy added here is true.
--
-- WHAT THIS ADDS. Only RESTRICTIVE policies, so they can narrow what the existing region policies allow and can never widen it.
--   * sites: a row is visible and writable when its project_id is null, or the caller is a member of that project (project_members),
--     or the caller is a System Admin, or the session is a background job context, or the session is the seed path.
--   * every other ordinary table in public that has row-level security on and a site_id column: the same test through the row's site.
-- Membership, not a chosen "current project": a person who belongs to two projects sees both, whichever one the switcher shows. The
-- project the switcher shows stays a convenience (project_members.is_default), not a security boundary, so no signed-context change is needed.
--
-- WHAT THIS DOES NOT CHANGE. No role, grant, existing policy or function signature changes. SECURITY DEFINER doors (owner pmis_definer,
-- BYPASSRLS) are NOT isolated by this migration: they bypass row-level security and keep their own access rules (as 9183 describes for
-- projects). This slice isolates direct table access and every RLS-governed path only. Isolating a definer door is a separate, per-door change.
-- A project-less site (project_id null) is visible to everyone by design: app_project_visible(NULL) is true.
-- Additive and safe to repeat.

CREATE OR REPLACE FUNCTION public.app_project_isolation_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- Fails closed on the isolation key: absent means off (the default), a boolean means what it says, and any other value present
  -- (a bad manual edit) means ON, so a mistake can only tighten access. It never raises inside a query. The master switch `enabled`
  -- must be the boolean true.
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> 'enabled') = 'boolean' THEN (value ->> 'enabled')::boolean ELSE false END
                          AND CASE WHEN NOT (value ? 'isolation') THEN false
                                   WHEN jsonb_typeof(value -> 'isolation') = 'boolean' THEN (value ->> 'isolation')::boolean
                                   ELSE true END
                   FROM public.settings WHERE key = 'multi_project.config'), false)
$$;

-- Background jobs (a verified session context with no person, via 'job' and a job name) are exempt from isolation: they run for the whole
-- system, not for a member (owner decision EXC-M205-JOB-EXEMPT, job context only). A session that names a person is never a job here, so
-- no signed-in person can use this path, and a job context without a name does not count.
CREATE OR REPLACE FUNCTION public.app_project_job_context() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_ctx_user() IS NULL AND public.app_ctx_via() = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.app_project_visible(p_project uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_project IS NULL
      OR public.app_project_job_context()
      OR public.app_actor_is_system_admin()
      OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = p_project AND m.user_id = public.app_actor())
$$;

CREATE OR REPLACE FUNCTION public.app_site_project_visible(p_site uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- A row with no site is not tied to a project and stays visible. A site id that points at no site row is NOT visible (fails closed,
  -- it is not read as an unassigned site); a real site with no project is visible through app_project_visible(NULL).
  SELECT p_site IS NULL
      OR EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site AND public.app_project_visible(s.project_id))
$$;

-- Owner pmis_definer (BYPASSRLS, the repo convention): the helpers read sites and project_members without recursing into their policies, and
-- they run as that owner, so they must not call app_is_seeding(): inside a definer function current_user is the owner and the test would
-- always be true. The seed path is tested in the policy expression below, where current_user is the caller.
-- Execute stays with PUBLIC like app_actor() and the other policy helpers: every role the policies apply to must be able to evaluate them.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.app_project_isolation_on() OWNER TO pmis_definer;
    ALTER FUNCTION public.app_project_job_context() OWNER TO pmis_definer;
    ALTER FUNCTION public.app_project_visible(uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.app_site_project_visible(uuid) OWNER TO pmis_definer;
    GRANT SELECT ON public.settings, public.projects, public.project_members, public.sites TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.settings, public.projects, public.project_members, public.sites TO sham_definer;
  END IF;
  -- The seed path reads sites as the migration role.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_migrator') THEN
    GRANT SELECT ON public.sites TO sham_migrator;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_migrator') THEN
    GRANT SELECT ON public.sites TO pmis_migrator;
  END IF;
END $$;

DO $$
DECLARE t record; expr text;
BEGIN
  FOR t IN
    SELECT c.relname AS tbl, EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'project_id' AND NOT a.attisdropped) AS has_project
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND c.relname NOT IN ('projects', 'project_members')
      AND (c.relname = 'sites' OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'site_id' AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped))
  LOOP
    IF t.tbl = 'sites' THEN
      expr := 'NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_project_visible(project_id)';
    ELSE
      expr := 'NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)';
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS project_isolation ON public.%I', t.tbl);
    EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL USING (%s) WITH CHECK (%s)', t.tbl, expr, expr);
  END LOOP;
END $$;
