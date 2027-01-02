-- Renumbered from 12633 to 9797 on 2026-12-19 (migration-chain coordination): lexicographic order ran 12633 before its dependencies; pmo_stage_gate_decisions/definitions are created in 9795, the app_project_* helpers in 9432, app_is_seeding in 0003 and plc22_initiation_decisions in 12083 (which sorts before four-digit numbers), so 9797 applies after them on a fresh database and before the 9887/9899 registry guards and 9979 blanket FORCE. Carrier is stacked; restack onto main is still owed before merge.
-- PMO register unification (Master decision 397, item 21): gates, PLC and initiation stay ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- The linkage is enforced, not just present: an all-or-nothing CHECK (a record is either a legacy
-- unlinked row with every linkage column NULL, or it carries the complete linkage with non-empty refs;
-- a steering-committee decision may never dangle without the complete linkage), a RESTRICTIVE
-- project-isolation policy in the 9432 pattern (it can only narrow access, never widen it: while
-- multi-project isolation is on, a linked row is visible/writable only to a member of its project,
-- a System Admin, a job context or the seed path; unlinked legacy rows stay visible), and a real
-- foreign key from committee_decision_ref to the steering committee's decision register
-- (plc22_initiation_decisions, migration 12083) when that table exists. If it does not exist yet,
-- a documented fail-closed CHECK keeps committee_decision_ref NULL until the FK can be late-bound,
-- so no unverifiable committee reference can ever be stored.
-- Mirror: apps/api/prisma/migrations/202701021626_pmo_unification_gates_plc/migration.sql (byte-identical).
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
      ADD COLUMN IF NOT EXISTS committee_decision_ref uuid;
    -- An earlier draft of this same migration added committee_decision_ref as text; convert it so
    -- the reference is a real uuid that can carry the foreign key below. Non-uuid text cannot name
    -- a committee decision and becomes NULL rather than surviving as an unverifiable reference.
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'pmo_stage_gate_decisions'
                 AND column_name = 'committee_decision_ref' AND data_type = 'text') THEN
      ALTER TABLE public.pmo_stage_gate_decisions
        ALTER COLUMN committee_decision_ref TYPE uuid
        USING (CASE WHEN committee_decision_ref ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                    THEN committee_decision_ref::uuid END);
    END IF;
    CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_pmo_project_ref_idx ON public.pmo_stage_gate_decisions (project_ref);
    CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_committee_decision_idx
      ON public.pmo_stage_gate_decisions (committee_decision_ref) WHERE committee_decision_ref IS NOT NULL;
    -- All-or-nothing linkage: legacy rows keep every linkage column NULL; a linked row carries
    -- project + plan item + unified request + responsible + due date, all non-empty. A committee
    -- decision reference is only allowed on a completely linked row.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'pmo_stage_gate_decisions_linkage_all_or_nothing'
                     AND conrelid = 'public.pmo_stage_gate_decisions'::regclass) THEN
      ALTER TABLE public.pmo_stage_gate_decisions
        ADD CONSTRAINT pmo_stage_gate_decisions_linkage_all_or_nothing CHECK (
          (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
           AND responsible_ref IS NULL AND due_date IS NULL AND committee_decision_ref IS NULL)
          OR
          (project_ref IS NOT NULL AND btrim(project_ref) <> ''
           AND plan_item_ref IS NOT NULL AND btrim(plan_item_ref) <> ''
           AND pmo_request_ref IS NOT NULL AND btrim(pmo_request_ref) <> ''
           AND responsible_ref IS NOT NULL AND btrim(responsible_ref) <> ''
           AND due_date IS NOT NULL));
    END IF;
    -- Real steering-committee linkage when its decision register exists (12083, in this carrier);
    -- otherwise the documented fail-closed pending constraint below.
    IF to_regclass('public.plc22_initiation_decisions') IS NOT NULL THEN
      ALTER TABLE public.pmo_stage_gate_decisions
        DROP CONSTRAINT IF EXISTS pmo_stage_gate_decisions_committee_ref_pending;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint
                     WHERE conname = 'pmo_stage_gate_decisions_committee_decision_fk'
                       AND conrelid = 'public.pmo_stage_gate_decisions'::regclass) THEN
        ALTER TABLE public.pmo_stage_gate_decisions
          ADD CONSTRAINT pmo_stage_gate_decisions_committee_decision_fk
          FOREIGN KEY (committee_decision_ref)
          REFERENCES public.plc22_initiation_decisions (id) ON DELETE RESTRICT;
      END IF;
      COMMENT ON COLUMN public.pmo_stage_gate_decisions.committee_decision_ref IS
        'Steering committee decision (plc22_initiation_decisions.id, 12083) this gate decision rests on; FK-enforced (9797). NULL only on a legacy unlinked row or a linked row decided without the committee.';
    ELSE
      IF NOT EXISTS (SELECT 1 FROM pg_constraint
                     WHERE conname = 'pmo_stage_gate_decisions_committee_ref_pending'
                       AND conrelid = 'public.pmo_stage_gate_decisions'::regclass) THEN
        ALTER TABLE public.pmo_stage_gate_decisions
          ADD CONSTRAINT pmo_stage_gate_decisions_committee_ref_pending
          CHECK (committee_decision_ref IS NULL);
      END IF;
      COMMENT ON COLUMN public.pmo_stage_gate_decisions.committee_decision_ref IS
        'Steering committee decision reference (9797): plc22_initiation_decisions does not exist in this database yet, so the fail-closed pending CHECK keeps this NULL; late-bind the FK to plc22_initiation_decisions(id) and drop pmo_stage_gate_decisions_committee_ref_pending when 12083 lands. No unverifiable reference may be stored meanwhile.';
    END IF;
    -- Project isolation (9432 pattern): RESTRICTIVE, so it only narrows the existing definer-only
    -- access and can never widen it. SECURITY DEFINER doors (sham_definer, BYPASSRLS) keep their
    -- own access rules, exactly as 9432 documents.
    ALTER TABLE public.pmo_stage_gate_decisions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.pmo_stage_gate_decisions FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS pmo_gates_project_isolation ON public.pmo_stage_gate_decisions;
    IF to_regprocedure('public.app_project_visible(uuid)') IS NOT NULL
       AND to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
       AND to_regprocedure('public.app_is_seeding()') IS NOT NULL THEN
      CREATE POLICY pmo_gates_project_isolation ON public.pmo_stage_gate_decisions
        AS RESTRICTIVE FOR ALL
        USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding()
               OR project_ref IS NULL
               OR (project_ref ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                   AND public.app_project_visible(project_ref::uuid)))
        WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding()
               OR project_ref IS NULL
               OR (project_ref ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                   AND public.app_project_visible(project_ref::uuid)));
    ELSE
      -- Isolation helpers (9432) absent: fail closed for linked rows on every RLS-governed path
      -- until the helpers land and this policy is refreshed; unlinked legacy rows stay visible.
      CREATE POLICY pmo_gates_project_isolation ON public.pmo_stage_gate_decisions
        AS RESTRICTIVE FOR ALL
        USING (project_ref IS NULL)
        WITH CHECK (project_ref IS NULL);
    END IF;
    COMMENT ON TABLE public.pmo_stage_gate_decisions IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage enforced all-or-nothing, committee decision FK-enforced, project-isolation policy restrictive; no per-project copy.';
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
    -- All-or-nothing linkage, same rule as the decisions register.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'pmo_stage_gate_definitions_linkage_all_or_nothing'
                     AND conrelid = 'public.pmo_stage_gate_definitions'::regclass) THEN
      ALTER TABLE public.pmo_stage_gate_definitions
        ADD CONSTRAINT pmo_stage_gate_definitions_linkage_all_or_nothing CHECK (
          (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
           AND responsible_ref IS NULL AND due_date IS NULL)
          OR
          (project_ref IS NOT NULL AND btrim(project_ref) <> ''
           AND plan_item_ref IS NOT NULL AND btrim(plan_item_ref) <> ''
           AND pmo_request_ref IS NOT NULL AND btrim(pmo_request_ref) <> ''
           AND responsible_ref IS NOT NULL AND btrim(responsible_ref) <> ''
           AND due_date IS NOT NULL));
    END IF;
    -- Project isolation (9432 pattern): RESTRICTIVE, narrows only, never widens.
    ALTER TABLE public.pmo_stage_gate_definitions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.pmo_stage_gate_definitions FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS pmo_gates_project_isolation ON public.pmo_stage_gate_definitions;
    IF to_regprocedure('public.app_project_visible(uuid)') IS NOT NULL
       AND to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
       AND to_regprocedure('public.app_is_seeding()') IS NOT NULL THEN
      CREATE POLICY pmo_gates_project_isolation ON public.pmo_stage_gate_definitions
        AS RESTRICTIVE FOR ALL
        USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding()
               OR project_ref IS NULL
               OR (project_ref ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                   AND public.app_project_visible(project_ref::uuid)))
        WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding()
               OR project_ref IS NULL
               OR (project_ref ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                   AND public.app_project_visible(project_ref::uuid)));
    ELSE
      CREATE POLICY pmo_gates_project_isolation ON public.pmo_stage_gate_definitions
        AS RESTRICTIVE FOR ALL
        USING (project_ref IS NULL)
        WITH CHECK (project_ref IS NULL);
    END IF;
    COMMENT ON TABLE public.pmo_stage_gate_definitions IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage enforced all-or-nothing, project-isolation policy restrictive; no per-project copy.';
  END IF;
END $$;
