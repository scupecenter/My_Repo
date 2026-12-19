-- PMO register unification (Master decision 397, item(s) 27+28): documents, library and knowledge stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/12618_pmo_unification_documents.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.library_form_templates') IS NOT NULL THEN
    ALTER TABLE public.library_form_templates
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS library_form_templates_pmo_project_ref_idx ON public.library_form_templates (project_ref);
    COMMENT ON TABLE public.library_form_templates IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.library_generated_docs') IS NOT NULL THEN
    ALTER TABLE public.library_generated_docs
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS library_generated_docs_pmo_project_ref_idx ON public.library_generated_docs (project_ref);
    COMMENT ON TABLE public.library_generated_docs IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
