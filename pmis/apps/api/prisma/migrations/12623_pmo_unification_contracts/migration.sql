-- PMO register unification (Master decision 397, item 10): contracts stay ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: apps/api/prisma/migrations/12623_pmo_unification_contracts/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- A contract links project, procurement, invoice and signature; signing reflects as state on the one register.
DO $$
BEGIN
  IF to_regclass('public.pmo_contracts') IS NOT NULL THEN
    ALTER TABLE public.pmo_contracts
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date,
      ADD COLUMN IF NOT EXISTS invoice_ref text,
      ADD COLUMN IF NOT EXISTS signature_ref text,
      ADD COLUMN IF NOT EXISTS supplier_ref text;
    CREATE INDEX IF NOT EXISTS pmo_contracts_pmo_project_ref_idx ON public.pmo_contracts (project_ref);
    COMMENT ON TABLE public.pmo_contracts IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
