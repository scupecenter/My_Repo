-- PMO register unification (Master decision 397, item(s) 35): intake and intake review stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mandatory linkage enforced: the five linkage columns are all-or-none on every write path (a partial
-- linkage is refused by the database, as in 9703/9704); unlinked intake rows stay readable and are
-- completed as a whole. The tables stay door-only, so no new policy or grant is opened here.
-- Renumbered 12622 -> 9493 (2026-12-19, coordinated migchain renumber): migration order is
-- lexicographic, so 12622 ran before 1629_intake_staging and the intake_staged half below
-- silently skipped on a fresh database; 9493 sorts after 0730_public_intake_forms and
-- 1629_intake_staging (both in main) and before the 9979 blanket-force migration.
-- Mirror: pmis/db/sql/9493_pmo_unification_intake.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.intake_submissions') IS NOT NULL THEN
    ALTER TABLE public.intake_submissions
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS intake_submissions_pmo_project_ref_idx ON public.intake_submissions (project_ref);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'intake_submissions_pmo_linkage_check'
                     AND conrelid = 'public.intake_submissions'::regclass) THEN
      ALTER TABLE public.intake_submissions ADD CONSTRAINT intake_submissions_pmo_linkage_check CHECK (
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
    COMMENT ON TABLE public.intake_submissions IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.intake_staged') IS NOT NULL THEN
    ALTER TABLE public.intake_staged
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS intake_staged_pmo_project_ref_idx ON public.intake_staged (project_ref);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'intake_staged_pmo_linkage_check'
                     AND conrelid = 'public.intake_staged'::regclass) THEN
      ALTER TABLE public.intake_staged ADD CONSTRAINT intake_staged_pmo_linkage_check CHECK (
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
    COMMENT ON TABLE public.intake_staged IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
