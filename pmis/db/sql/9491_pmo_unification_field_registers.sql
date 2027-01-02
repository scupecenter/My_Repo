-- PMO register unification (Master decision 397, item(s) 33): field registers and forms stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/9491_pmo_unification_field_registers.sql (byte-identical).
-- Renumbered 12620 -> 9491 (2026-12-19, migchain coordination): migration order is lexicographic, so 12620
-- replayed before 1496_field_forms creates field_form_submissions and the guard below silently skipped the
-- linkage columns on a fresh database. 9491 sorts after 1496 (and 9432/9487/9490), before 9496/9506/9979.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.field_form_submissions') IS NOT NULL THEN
    ALTER TABLE public.field_form_submissions
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS field_form_submissions_pmo_project_ref_idx ON public.field_form_submissions (project_ref);
    COMMENT ON TABLE public.field_form_submissions IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
