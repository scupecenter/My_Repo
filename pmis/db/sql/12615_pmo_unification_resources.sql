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
-- Mirror: pmis/db/sql/12615_pmo_unification_resources.sql (byte-identical).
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
