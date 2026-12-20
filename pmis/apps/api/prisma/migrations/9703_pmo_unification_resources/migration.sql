-- PMO register unification (Master decision 397, item(s) 18+19): resource demand, capacity and allocation stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mandatory linkage enforced: the five linkage columns are all-or-none on every write path (a partial
-- linkage is refused by the database); existing unlinked rows stay readable and are completed as a whole.
-- Coordinated isolation: a restrictive policy narrows linked rows by their project_ref when project
-- isolation is on; an unlinked row stays visible to its requester only, and a bogus project_ref fails
-- closed for a non-admin. PMO/admin and job contexts keep full allowed read. Restrictive only: it can
-- narrow the existing policies, never widen them (pmo_demands stays door-only: no permissive policy).
-- Mirror: pmis/db/sql/9703_pmo_unification_resources.sql (byte-identical).
-- Renumbered 2026-12-19 from 12615 to 9703: migration order is lexical, so 12615 ran
-- BEFORE its dependencies pmo_demands (9612) and pmo_allocations (9669) and silently
-- skipped the linkage/isolation on a fresh database; 9703 sorts after 9669 (the last
-- dependency) and before the 9979 blanket FORCE, so every block below applies.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.pmo_demands') IS NOT NULL THEN
    ALTER TABLE public.pmo_demands
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS pmo_demands_pmo_project_ref_idx ON public.pmo_demands (project_ref);
    CREATE INDEX IF NOT EXISTS pmo_demands_pmo_plan_item_ref_idx ON public.pmo_demands (plan_item_ref);
    CREATE INDEX IF NOT EXISTS pmo_demands_pmo_request_ref_idx ON public.pmo_demands (pmo_request_ref);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_demands_pmo_linkage_check') THEN
      ALTER TABLE public.pmo_demands ADD CONSTRAINT pmo_demands_pmo_linkage_check CHECK (
        (nullif(btrim(coalesce(project_ref, '')), '') IS NULL
         AND nullif(btrim(coalesce(plan_item_ref, '')), '') IS NULL
         AND nullif(btrim(coalesce(pmo_request_ref, '')), '') IS NULL
         AND nullif(btrim(coalesce(responsible_ref, '')), '') IS NULL
         AND due_date IS NULL)
        OR
        (nullif(btrim(coalesce(project_ref, '')), '') IS NOT NULL
         AND nullif(btrim(coalesce(plan_item_ref, '')), '') IS NOT NULL
         AND nullif(btrim(coalesce(pmo_request_ref, '')), '') IS NOT NULL
         AND nullif(btrim(coalesce(responsible_ref, '')), '') IS NOT NULL
         AND due_date IS NOT NULL));
    END IF;
    COMMENT ON TABLE public.pmo_demands IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.pmo_allocations') IS NOT NULL THEN
    ALTER TABLE public.pmo_allocations
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS pmo_allocations_pmo_project_ref_idx ON public.pmo_allocations (project_ref);
    CREATE INDEX IF NOT EXISTS pmo_allocations_pmo_plan_item_ref_idx ON public.pmo_allocations (plan_item_ref);
    CREATE INDEX IF NOT EXISTS pmo_allocations_pmo_request_ref_idx ON public.pmo_allocations (pmo_request_ref);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_allocations_pmo_linkage_check') THEN
      ALTER TABLE public.pmo_allocations ADD CONSTRAINT pmo_allocations_pmo_linkage_check CHECK (
        (nullif(btrim(coalesce(project_ref, '')), '') IS NULL
         AND nullif(btrim(coalesce(plan_item_ref, '')), '') IS NULL
         AND nullif(btrim(coalesce(pmo_request_ref, '')), '') IS NULL
         AND nullif(btrim(coalesce(responsible_ref, '')), '') IS NULL
         AND due_date IS NULL)
        OR
        (nullif(btrim(coalesce(project_ref, '')), '') IS NOT NULL
         AND nullif(btrim(coalesce(plan_item_ref, '')), '') IS NOT NULL
         AND nullif(btrim(coalesce(pmo_request_ref, '')), '') IS NOT NULL
         AND nullif(btrim(coalesce(responsible_ref, '')), '') IS NOT NULL
         AND due_date IS NOT NULL));
    END IF;
    COMMENT ON TABLE public.pmo_allocations IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;

-- The linkage-visibility function below calls app_project_isolation_on(),
-- app_project_job_context() and app_project_visible(uuid), defined in 9432_project_isolation
-- (lexically before 9703). They are restated here with the exact 9432 definitions so this
-- migration stays self-sufficient; re-applying the identical definitions is a no-op.
-- No behaviour change.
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

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.app_project_isolation_on() OWNER TO pmis_definer;
    ALTER FUNCTION public.app_project_job_context() OWNER TO pmis_definer;
    ALTER FUNCTION public.app_project_visible(uuid) OWNER TO pmis_definer;
    GRANT SELECT ON public.settings, public.projects, public.project_members TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.settings, public.projects, public.project_members TO sham_definer;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_resources_linkage_visible(p_project_ref text, p_requested_by uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT NOT public.app_project_isolation_on()
      OR public.app_actor_is_system_admin()
      OR public.app_project_job_context()
      OR (nullif(btrim(coalesce(p_project_ref, '')), '') IS NULL AND p_requested_by = public.app_actor())
      OR EXISTS (SELECT 1 FROM public.projects p
                 WHERE (p.id::text = btrim(p_project_ref) OR p.code = btrim(p_project_ref))
                   AND public.app_project_visible(p.id))
$$;

-- Policy predicate only: PUBLIC needs no direct EXECUTE (public-execute gate); the app roles that
-- evaluate the restrictive policies keep it explicitly.
REVOKE EXECUTE ON FUNCTION public.pmo_resources_linkage_visible(text, uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_resources_linkage_visible(text, uuid) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_resources_linkage_visible(text, uuid) TO pmis_app;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.pmo_resources_linkage_visible(text, uuid) OWNER TO pmis_definer;
    GRANT SELECT ON public.projects, public.project_members, public.settings TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.projects, public.project_members, public.settings TO sham_definer;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.pmo_demands') IS NOT NULL THEN
    DROP POLICY IF EXISTS pmo_demands_project_isolation ON public.pmo_demands;
    CREATE POLICY pmo_demands_project_isolation ON public.pmo_demands AS RESTRICTIVE FOR ALL
      USING (public.app_is_seeding() OR public.pmo_resources_linkage_visible(project_ref, requested_by))
      WITH CHECK (public.app_is_seeding() OR public.pmo_resources_linkage_visible(project_ref, requested_by));
  END IF;
  IF to_regclass('public.pmo_allocations') IS NOT NULL THEN
    DROP POLICY IF EXISTS pmo_allocations_project_isolation ON public.pmo_allocations;
    CREATE POLICY pmo_allocations_project_isolation ON public.pmo_allocations AS RESTRICTIVE FOR ALL
      USING (public.app_is_seeding() OR public.pmo_resources_linkage_visible(project_ref, requested_by))
      WITH CHECK (public.app_is_seeding() OR public.pmo_resources_linkage_visible(project_ref, requested_by));
  END IF;
END $$;
