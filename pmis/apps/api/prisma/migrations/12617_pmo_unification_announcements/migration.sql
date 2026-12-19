-- PMO register unification (Master decision 397, item(s) 26): announcements stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/12617_pmo_unification_announcements.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.announcements') IS NOT NULL THEN
    ALTER TABLE public.announcements
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS announcements_pmo_project_ref_idx ON public.announcements (project_ref);
    COMMENT ON TABLE public.announcements IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;

-- An announcement targets one project, several projects, or all projects from the one register;
-- acknowledgement stays per recipient, so a project announcement never reaches another project.
DO $$
BEGIN
  IF to_regclass('public.announcement_targets') IS NOT NULL THEN
    ALTER TABLE public.announcement_targets DROP CONSTRAINT IF EXISTS announcement_targets_kind_check;
    ALTER TABLE public.announcement_targets ADD CONSTRAINT announcement_targets_kind_check
      CHECK (kind IN ('user', 'group', 'role', 'department', 'project'));
  END IF;
END $$;
