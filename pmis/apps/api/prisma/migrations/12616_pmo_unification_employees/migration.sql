-- PMO register unification (Master decision 397, item(s) 22): staff registry, users and roles stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/12616_pmo_unification_employees.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);


-- PMO staff carry an explicit PMO team instead of 'none' (decision 397): the one staff register is
-- owned by PMO; a project sees only its assigned people, PMO sees all it is allowed.
DO $$
BEGIN
  IF to_regclass('public.staff_registry') IS NOT NULL THEN
    ALTER TABLE public.staff_registry DROP CONSTRAINT IF EXISTS staff_registry_team_check;
    ALTER TABLE public.staff_registry ADD CONSTRAINT staff_registry_team_check
      CHECK (team IN ('cw', 'te', 'both', 'none', 'pmo'));
    ALTER TABLE public.staff_registry
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS staff_registry_pmo_project_ref_idx ON public.staff_registry (project_ref);
    COMMENT ON TABLE public.staff_registry IS 'PMO register unification (decision 397): one central PMO-owned staff register, two perspectives (PMO all allowed, project only its assigned people, filtered server- and database-side); PMO team explicit instead of none; mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
-- The save door must accept the PMO team too: people_save_staff (0141) still lists only cw/te/both/none,
-- so a PATCH with team='pmo' would pass the API and the check constraint yet be refused by the door.
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.people_save_staff(text,jsonb,text,integer)') IS NOT NULL THEN
    def := pg_get_functiondef('public.people_save_staff(text,jsonb,text,integer)'::regprocedure);
    IF position('''pmo''' IN def) = 0 THEN
      IF position('NOT IN (''cw'', ''te'', ''both'', ''none'')' IN def) = 0 THEN
        RAISE EXCEPTION 'people_save_staff() has no team list to patch';
      END IF;
      def := replace(def, 'NOT IN (''cw'', ''te'', ''both'', ''none'')', 'NOT IN (''cw'', ''te'', ''both'', ''none'', ''pmo'')');
      def := replace(def, 'One of cw, te, both, none.', 'One of cw, te, both, none, pmo.');
      EXECUTE def;
    END IF;
  END IF;
END $$;
