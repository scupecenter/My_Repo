-- Renumbered from 12634 to 9706 on 2026-12-19 (migration-chain coordination): lexicographic order ran 12634 before its dependencies; wiki_pages is created in 4250 and last touched in 8066 in main, so 9706 applies after them on a fresh database and before the 9887/9899 registry guards and 9979 blanket FORCE. Carrier is stacked; restack onto main is still owed before merge.
-- PMO register unification (Master decision 397, item(s) 28): forms, media and knowledge stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/9706_pmo_unification_knowledge.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.wiki_pages') IS NOT NULL THEN
    ALTER TABLE public.wiki_pages
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS wiki_pages_pmo_project_ref_idx ON public.wiki_pages (project_ref);
    -- Mandatory linkage is enforced, not just carried: either the whole
    -- project + plan item + unified request + responsible + due date set is
    -- present and non-blank, or none of it is. A partial linkage is refused
    -- by the database on every write path. Existing rows carry all-NULL
    -- linkage (the columns are new here), so this cannot fail on them.
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = 'wiki_pages_pmo_linkage_check'
         AND conrelid = 'public.wiki_pages'::regclass
    ) THEN
      ALTER TABLE public.wiki_pages
        ADD CONSTRAINT wiki_pages_pmo_linkage_check CHECK (
          (project_ref IS NULL AND plan_item_ref IS NULL
           AND pmo_request_ref IS NULL AND responsible_ref IS NULL
           AND due_date IS NULL)
          OR (project_ref IS NOT NULL AND length(btrim(project_ref)) > 0
           AND plan_item_ref IS NOT NULL AND length(btrim(plan_item_ref)) > 0
           AND pmo_request_ref IS NOT NULL AND length(btrim(pmo_request_ref)) > 0
           AND responsible_ref IS NOT NULL AND length(btrim(responsible_ref)) > 0
           AND due_date IS NOT NULL)
        );
    END IF;
    COMMENT ON TABLE public.wiki_pages IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
