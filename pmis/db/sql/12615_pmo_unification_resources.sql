-- PMO register unification (Master decision 397, item(s) 18+19): resource demand, capacity and allocation stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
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
    COMMENT ON TABLE public.pmo_allocations IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
