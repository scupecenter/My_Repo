-- PMO register unification (Master decision 397, item 21): gates, PLC and initiation stay ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: apps/api/prisma/migrations/12627_pmo_unification_gates_plc/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- A gate decision links project, plan and the steering committee above PMO, and reflects only in its own project.
DO $$
BEGIN
  IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN
    ALTER TABLE public.pmo_stage_gate_decisions
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date,
      ADD COLUMN IF NOT EXISTS committee_decision_ref text;
    CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_pmo_project_ref_idx ON public.pmo_stage_gate_decisions (project_ref);
    COMMENT ON TABLE public.pmo_stage_gate_decisions IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;

-- A gate decision links project, plan and the steering committee above PMO, and reflects only in its own project.
DO $$
BEGIN
  IF to_regclass('public.pmo_stage_gate_definitions') IS NOT NULL THEN
    ALTER TABLE public.pmo_stage_gate_definitions
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS pmo_stage_gate_definitions_pmo_project_ref_idx ON public.pmo_stage_gate_definitions (project_ref);
    COMMENT ON TABLE public.pmo_stage_gate_definitions IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
