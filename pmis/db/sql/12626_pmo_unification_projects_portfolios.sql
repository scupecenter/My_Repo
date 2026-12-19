-- PMO register unification (Master decision 397, item 17): projects and portfolios stay ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: apps/api/prisma/migrations/12626_pmo_unification_projects_portfolios/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- The PMO projects register is the origin and entry of projects; entry is filtered by the person's project assignment, PMO sees all projects and portfolios.
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    ALTER TABLE public.projects
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date,
      ADD COLUMN IF NOT EXISTS portfolio_ref text;
    CREATE INDEX IF NOT EXISTS projects_pmo_project_ref_idx ON public.projects (project_ref);
    COMMENT ON TABLE public.projects IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;

-- The PMO projects register is the origin and entry of projects; entry is filtered by the person's project assignment, PMO sees all projects and portfolios.
DO $$
BEGIN
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    ALTER TABLE public.pmo_portfolios
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS pmo_portfolios_pmo_project_ref_idx ON public.pmo_portfolios (project_ref);
    COMMENT ON TABLE public.pmo_portfolios IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
