-- PMO register unification (Master decision 397, item 17): projects and portfolios stay ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables), enforced all-or-nothing by CHECK on every
-- write path (unlinked central rows stay valid; partial linkage is refused). Additive only; no grant change
-- (the blanket app grants cover the new columns; no definer door is added here).
-- Mirror pair: prisma migration 9700_pmo_unification_projects_portfolios and db/sql copy, byte-identical.
-- Renumbered from 12626 (2026-12-19): migration order is lexicographic, so 12626 ran before
-- 9643_pmo_projects_portfolio creates pmo_portfolios and the guarded portfolios block silently
-- skipped on a fresh database, leaving the linkage unapplied with nothing to re-apply it.
-- 9700 sorts after 9643 (and after projects), before 9701/9702/9890/9979; content otherwise unchanged.
SELECT set_config('app.region_ids', '*', true);

-- The PMO projects register is the origin and entry of projects; entry is filtered by the person's project assignment, PMO sees all projects and portfolios.
DO $$
DECLARE existing text;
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
    CREATE INDEX IF NOT EXISTS projects_pmo_plan_item_ref_idx ON public.projects (plan_item_ref);
    CREATE INDEX IF NOT EXISTS projects_pmo_request_ref_idx ON public.projects (pmo_request_ref);
    CREATE INDEX IF NOT EXISTS projects_pmo_responsible_ref_idx ON public.projects (responsible_ref);
    CREATE INDEX IF NOT EXISTS projects_pmo_portfolio_ref_idx ON public.projects (portfolio_ref);
    -- Mandatory linkage, enforced (not just carried): all five together, none blank, or none.
    ALTER TABLE public.projects DROP CONSTRAINT IF EXISTS projects_pmo_linkage_check;
    ALTER TABLE public.projects ADD CONSTRAINT projects_pmo_linkage_check CHECK (
      (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
        AND responsible_ref IS NULL AND due_date IS NULL)
      OR
      (char_length(btrim(project_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(plan_item_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(pmo_request_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(responsible_ref)) BETWEEN 1 AND 200
        AND due_date IS NOT NULL)
    );
    -- Preserve any existing table comment; append the unification marker once.
    existing := obj_description('public.projects'::regclass, 'pg_class');
    IF existing IS NULL OR position('PMO register unification (decision 397)' IN existing) = 0 THEN
      EXECUTE format('COMMENT ON TABLE public.projects IS %L',
                     coalesce(existing || ' ', '') || 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage enforced all-or-nothing; no per-project copy.');
    END IF;
  END IF;
END $$;

-- Portfolios are the same central register's grouping perspective; PMO sees all portfolios, a project only its own.
DO $$
DECLARE existing text;
BEGIN
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    ALTER TABLE public.pmo_portfolios
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS pmo_portfolios_pmo_project_ref_idx ON public.pmo_portfolios (project_ref);
    CREATE INDEX IF NOT EXISTS pmo_portfolios_pmo_plan_item_ref_idx ON public.pmo_portfolios (plan_item_ref);
    CREATE INDEX IF NOT EXISTS pmo_portfolios_pmo_request_ref_idx ON public.pmo_portfolios (pmo_request_ref);
    CREATE INDEX IF NOT EXISTS pmo_portfolios_pmo_responsible_ref_idx ON public.pmo_portfolios (responsible_ref);
    -- Mandatory linkage, enforced (not just carried): all five together, none blank, or none.
    ALTER TABLE public.pmo_portfolios DROP CONSTRAINT IF EXISTS pmo_portfolios_pmo_linkage_check;
    ALTER TABLE public.pmo_portfolios ADD CONSTRAINT pmo_portfolios_pmo_linkage_check CHECK (
      (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
        AND responsible_ref IS NULL AND due_date IS NULL)
      OR
      (char_length(btrim(project_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(plan_item_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(pmo_request_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(responsible_ref)) BETWEEN 1 AND 200
        AND due_date IS NOT NULL)
    );
    -- Preserve any existing table comment; append the unification marker once.
    existing := obj_description('public.pmo_portfolios'::regclass, 'pg_class');
    IF existing IS NULL OR position('PMO register unification (decision 397)' IN existing) = 0 THEN
      EXECUTE format('COMMENT ON TABLE public.pmo_portfolios IS %L',
                     coalesce(existing || ' ', '') || 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage enforced all-or-nothing; no per-project copy.');
    END IF;
  END IF;
END $$;
