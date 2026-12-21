-- PMO register unification (Master decision 397, item 23): attendance and timesheets stay ONE central
-- register, owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only
-- its own records, filtered server- and database-side by project scope). No second register, no
-- per-project copy. Mirror: pmis/db/sql/9490_pmo_unification_attendance.sql (byte-identical). Renumbered from 12638:
-- migration order is lexicographic, so 12638 replayed before its dependencies 1452 (timesheet_weeks),
-- 9416 (attendance_entries) and 9432 (project isolation) and failed a fresh database; 9490 sorts
-- after all of them and before 9957/9979/9998.
--
-- Linkage, adapted to the actual model without breaking legitimate rows: a punch may be off-site with
-- no site and no task (9416, settings-gated) and a timesheet week may span projects (1452), so the
-- five linkage columns are all-or-none. A linked row must carry project + plan item (task) + unified
-- request + responsible + due date, all non-blank and well-formed, enforced by CHECK on every write
-- path; a partial or blank linkage is refused. An unlinked legacy row stays central-only: it never
-- enters a project perspective unless its own site already belongs to that project. The only linkage
-- writer is attendance_pmo_linkage_set (admin.settings), which refuses a fake project, plan item or
-- responsible and a project that is not the project of the row's site/task, and audits the change.
-- Site, state (approval / week state) and the audit trail already ride the existing tables.
--
-- Isolation: a restrictive pmo_project_isolation policy on both tables narrows direct table access
-- when project isolation is on (9432): a linked row is visible/writable only to members of its
-- project, a System Admin, a job context or the seed path; it can only narrow, never widen, the
-- existing policies. The register door attendance_pmo_register enforces the same boundary for the
-- definer path: PMO perspective = admin.settings or attendance.read region scope, project
-- perspective = that scope plus project membership (or System Admin), filtered by the derived
-- project (linkage project, else the site's project; a linked timesheet week belongs to its
-- linkage project alone) before rows, search, totals and timesheets are
-- computed, so nothing of another project leaks through any of them. Fail-closed: an unknown or
-- unjoined project answers not_found, an unlinked off-site row never enters a project perspective.
-- Additive and safe to repeat; a missing register table is an explicit failure, never a silent no-op.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.attendance_entries') IS NULL THEN
    RAISE EXCEPTION '9490: attendance_entries (9416) is missing; refusing to no-op' USING ERRCODE = 'undefined_table';
  END IF;
  IF to_regclass('public.timesheet_weeks') IS NULL THEN
    RAISE EXCEPTION '9490: timesheet_weeks (1452) is missing; refusing to no-op' USING ERRCODE = 'undefined_table';
  END IF;
END $$;

ALTER TABLE public.attendance_entries
  ADD COLUMN IF NOT EXISTS project_ref text,
  ADD COLUMN IF NOT EXISTS plan_item_ref text,
  ADD COLUMN IF NOT EXISTS pmo_request_ref text,
  ADD COLUMN IF NOT EXISTS responsible_ref text,
  ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE public.timesheet_weeks
  ADD COLUMN IF NOT EXISTS project_ref text,
  ADD COLUMN IF NOT EXISTS plan_item_ref text,
  ADD COLUMN IF NOT EXISTS pmo_request_ref text,
  ADD COLUMN IF NOT EXISTS responsible_ref text,
  ADD COLUMN IF NOT EXISTS due_date date;
CREATE INDEX IF NOT EXISTS attendance_entries_pmo_project_ref_idx ON public.attendance_entries (project_ref);
CREATE INDEX IF NOT EXISTS timesheet_weeks_pmo_project_ref_idx ON public.timesheet_weeks (project_ref);

-- All-or-none mandatory linkage: either the legacy unlinked row (all five NULL, central-only) or the
-- complete linkage. Blank, partial or malformed linkage is refused on insert and update alike.
ALTER TABLE public.attendance_entries DROP CONSTRAINT IF EXISTS attendance_entries_pmo_linkage_complete;
ALTER TABLE public.attendance_entries ADD CONSTRAINT attendance_entries_pmo_linkage_complete CHECK (
  (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL AND responsible_ref IS NULL AND due_date IS NULL)
  OR (project_ref IS NOT NULL AND project_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND plan_item_ref IS NOT NULL AND plan_item_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND responsible_ref IS NOT NULL AND responsible_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND pmo_request_ref IS NOT NULL
      AND char_length(btrim(pmo_request_ref)) BETWEEN 3 AND 200
      AND due_date IS NOT NULL));
ALTER TABLE public.timesheet_weeks DROP CONSTRAINT IF EXISTS timesheet_weeks_pmo_linkage_complete;
ALTER TABLE public.timesheet_weeks ADD CONSTRAINT timesheet_weeks_pmo_linkage_complete CHECK (
  (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL AND responsible_ref IS NULL AND due_date IS NULL)
  OR (project_ref IS NOT NULL AND project_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND plan_item_ref IS NOT NULL AND plan_item_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND responsible_ref IS NOT NULL AND responsible_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND pmo_request_ref IS NOT NULL
      AND char_length(btrim(pmo_request_ref)) BETWEEN 3 AND 200
      AND due_date IS NOT NULL));

COMMENT ON TABLE public.attendance_entries IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); all-or-none mandatory project/plan/request/responsible/due linkage; no per-project copy.';
COMMENT ON TABLE public.timesheet_weeks IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); all-or-none mandatory project/plan/request/responsible/due linkage; no per-project copy.';

-- Project isolation for direct table access (restrictive, narrows only; see header).
ALTER TABLE public.attendance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE public.timesheet_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timesheet_weeks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pmo_project_isolation ON public.attendance_entries;
CREATE POLICY pmo_project_isolation ON public.attendance_entries AS RESTRICTIVE FOR ALL
  USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding()
         OR project_ref IS NULL OR public.app_project_visible(project_ref::uuid))
  WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding()
         OR project_ref IS NULL OR public.app_project_visible(project_ref::uuid));
DROP POLICY IF EXISTS pmo_project_isolation ON public.timesheet_weeks;
CREATE POLICY pmo_project_isolation ON public.timesheet_weeks AS RESTRICTIVE FOR ALL
  USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding()
         OR project_ref IS NULL OR public.app_project_visible(project_ref::uuid))
  WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding()
         OR project_ref IS NULL OR public.app_project_visible(project_ref::uuid));

-- The one linkage writer. admin.settings only; validates every reference against the live rows so a
-- fake or mismatched linkage is refused, and audits before/after. All five NULL clears the linkage
-- back to the central-only legacy state; a partial set is refused here and by the CHECK constraint.
CREATE OR REPLACE FUNCTION public.attendance_pmo_linkage_set(
  p_kind text, p_id uuid, p_project uuid, p_plan_item uuid,
  p_request text, p_responsible uuid, p_due date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  bef jsonb; aft jsonb; entry public.attendance_entries; week public.timesheet_weeks;
  site_project uuid; task_project uuid; owner_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_kind NOT IN ('attendance', 'timesheet') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'kind is attendance or timesheet.'));
  END IF;
  IF p_kind = 'attendance' THEN
    SELECT * INTO entry FROM public.attendance_entries WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', '{}'::jsonb); END IF;
    owner_id := entry.user_id;
    SELECT s.project_id INTO site_project FROM public.sites s WHERE s.id = entry.site_id;
    bef := jsonb_build_object('project_ref', entry.project_ref, 'plan_item_ref', entry.plan_item_ref,
      'pmo_request_ref', entry.pmo_request_ref, 'responsible_ref', entry.responsible_ref, 'due_date', entry.due_date);
  ELSE
    SELECT * INTO week FROM public.timesheet_weeks WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', '{}'::jsonb); END IF;
    owner_id := week.person_id;
    bef := jsonb_build_object('project_ref', week.project_ref, 'plan_item_ref', week.plan_item_ref,
      'pmo_request_ref', week.pmo_request_ref, 'responsible_ref', week.responsible_ref, 'due_date', week.due_date);
  END IF;
  IF p_project IS NULL AND p_plan_item IS NULL AND nullif(btrim(coalesce(p_request, '')), '') IS NULL
     AND p_responsible IS NULL AND p_due IS NULL THEN
    aft := jsonb_build_object('project_ref', NULL, 'plan_item_ref', NULL, 'pmo_request_ref', NULL,
      'responsible_ref', NULL, 'due_date', NULL);
  ELSE
    IF p_project IS NULL OR p_plan_item IS NULL OR char_length(btrim(coalesce(p_request, ''))) NOT BETWEEN 3 AND 200
       OR p_responsible IS NULL OR p_due IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'PMO linkage is all-or-none: project, plan item, unified request, responsible and due date are all required.'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The linkage project does not exist.'));
    END IF;
    SELECT s.project_id INTO task_project
      FROM public.task_instances t JOIN public.sites s ON s.id = t.site_id WHERE t.id = p_plan_item;
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The linkage plan item does not exist.'));
    END IF;
    IF task_project IS DISTINCT FROM p_project THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The plan item does not belong to the linkage project.'));
    END IF;
    IF site_project IS NOT NULL AND site_project IS DISTINCT FROM p_project THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The row site does not belong to the linkage project.'));
    END IF;
    IF p_responsible IS DISTINCT FROM owner_id THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The responsible person is the person of the row.'));
    END IF;
    aft := jsonb_build_object('project_ref', p_project::text, 'plan_item_ref', p_plan_item::text,
      'pmo_request_ref', btrim(p_request), 'responsible_ref', p_responsible::text, 'due_date', p_due);
  END IF;
  IF p_kind = 'attendance' THEN
    UPDATE public.attendance_entries
       SET project_ref = aft ->> 'project_ref', plan_item_ref = aft ->> 'plan_item_ref',
           pmo_request_ref = aft ->> 'pmo_request_ref', responsible_ref = aft ->> 'responsible_ref',
           due_date = nullif(aft ->> 'due_date', '')::date
     WHERE id = p_id;
  ELSE
    UPDATE public.timesheet_weeks
       SET project_ref = aft ->> 'project_ref', plan_item_ref = aft ->> 'plan_item_ref',
           pmo_request_ref = aft ->> 'pmo_request_ref', responsible_ref = aft ->> 'responsible_ref',
           due_date = nullif(aft ->> 'due_date', '')::date
     WHERE id = p_id;
  END IF;
  PERFORM public.log_audit_write('attendance_pmo_linkage', p_kind, p_id::text, bef, aft, 'PMO register linkage (9490)');
  RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'linkage', aft);
END $$;

-- The one register, two perspectives. Rows, search, totals and timesheets all come from the same
-- filtered set, so a project perspective cannot leak another project through any of them.
CREATE OR REPLACE FUNCTION public.attendance_pmo_register(
  p_perspective text, p_project_id uuid, p_from date, p_to date, p_search text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  regs integer[]; f date; t date; q text := nullif(btrim(coalesce(p_search, '')), '');
  items_json jsonb; tot_json jsonb; sheets_json jsonb; sheet_tot_json jsonb;
BEGIN
  IF p_perspective NOT IN ('pmo', 'project') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'perspective is pmo or project.'));
  END IF;
  regs := public.attendance_read_scope();
  IF p_perspective = 'pmo' AND p_project_id IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The PMO perspective takes no project; use the project perspective.'));
  END IF;
  IF p_perspective = 'project' THEN
    IF p_project_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project_id)
       OR NOT (public.app_actor_is_system_admin()
               OR EXISTS (SELECT 1 FROM public.project_members m
                          WHERE m.project_id = p_project_id AND m.user_id = public.app_actor())) THEN
      PERFORM public.wf_err('not_found', '{}'::jsonb);
    END IF;
  END IF;
  t := coalesce(p_to, public.cal_today());
  f := coalesce(p_from, t - 30);
  IF f > t OR t - f > 62 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The register range is at most 62 days.'));
  END IF;
  WITH scoped AS (
    SELECT e.*, u.display_name, st.site_code, st.region_id AS site_region,
           coalesce(nullif(e.project_ref, '')::uuid, st.project_id) AS derived_project
      FROM public.attendance_entries e
      JOIN public.users u ON u.id = e.user_id
      LEFT JOIN public.sites st ON st.id = e.site_id
     WHERE e.local_date BETWEEN f AND t
       AND (regs IS NULL OR st.region_id = ANY (regs))
       AND (p_perspective = 'pmo'
            OR coalesce(nullif(e.project_ref, '')::uuid, st.project_id) = p_project_id)
       AND (p_perspective = 'project'
            OR NOT public.app_project_isolation_on() OR public.app_is_seeding()
            OR public.app_project_visible(coalesce(nullif(e.project_ref, '')::uuid, st.project_id)))
       AND (q IS NULL OR u.display_name ILIKE '%' || q || '%'
            OR coalesce(st.site_code, '') ILIKE '%' || q || '%'
            OR coalesce(e.pmo_request_ref, '') ILIKE '%' || q || '%')
  ), tot AS (
    SELECT jsonb_build_object(
           'entries', count(*), 'open', count(*) FILTER (WHERE out_at IS NULL),
           'pending', count(*) FILTER (WHERE approval = 'pending'),
           'approved', count(*) FILTER (WHERE approval = 'approved'),
           'rejected', count(*) FILTER (WHERE approval = 'rejected'),
           'on_site', count(*) FILTER (WHERE in_on_site),
           'people', count(DISTINCT user_id),
           'linked', count(*) FILTER (WHERE project_ref IS NOT NULL)) AS totals_json
      FROM scoped
  ), page AS (
    SELECT public.attendance_entry_json((SELECT ae FROM public.attendance_entries ae WHERE ae.id = s.id))
             || jsonb_build_object(
             'display_name', s.display_name, 'project_id', s.derived_project,
             'project_code', (SELECT p.code FROM public.projects p WHERE p.id = s.derived_project),
             'state', s.approval,
             'linkage', jsonb_build_object('project_ref', s.project_ref, 'plan_item_ref', s.plan_item_ref,
               'pmo_request_ref', s.pmo_request_ref, 'responsible_ref', s.responsible_ref, 'due_date', s.due_date)) AS item
      FROM scoped s ORDER BY s.local_date DESC, s.in_at DESC LIMIT 500
  )
  SELECT (SELECT totals_json FROM tot),
         coalesce((SELECT jsonb_agg(item ORDER BY item ->> 'local_date' DESC, item ->> 'in_at' DESC) FROM page), '[]'::jsonb)
    INTO tot_json, items_json;
  WITH scoped_weeks AS (
    SELECT w.*, u.display_name
      FROM public.timesheet_weeks w
      JOIN public.users u ON u.id = w.person_id
     WHERE w.week_start <= t AND w.week_start + 6 >= f
       AND (regs IS NULL OR EXISTS (SELECT 1 FROM public.time_entries te
                                     WHERE te.person_id = w.person_id
                                       AND te.day >= w.week_start AND te.day < w.week_start + 7
                                       AND te.region_id = ANY (regs)))
       AND (p_perspective = 'pmo'
            OR nullif(w.project_ref, '')::uuid = p_project_id
            OR (w.project_ref IS NULL AND EXISTS (SELECT 1 FROM public.time_entries te
                       JOIN public.task_instances ti ON ti.id = te.task_id
                       JOIN public.sites s ON s.id = ti.site_id
                        WHERE te.person_id = w.person_id
                          AND te.day >= w.week_start AND te.day < w.week_start + 7
                          AND s.project_id = p_project_id)))
       AND (p_perspective = 'project'
            OR NOT public.app_project_isolation_on() OR public.app_is_seeding()
            OR w.project_ref IS NULL
            OR public.app_project_visible(w.project_ref::uuid))
       AND (q IS NULL OR u.display_name ILIKE '%' || q || '%'
            OR coalesce(w.pmo_request_ref, '') ILIKE '%' || q || '%')
  ), tot AS (
    SELECT jsonb_build_object('weeks', count(*),
           'submitted', count(*) FILTER (WHERE state = 'submitted'),
           'approved', count(*) FILTER (WHERE state = 'approved'),
           'returned', count(*) FILTER (WHERE state = 'returned'),
           'linked', count(*) FILTER (WHERE project_ref IS NOT NULL)) AS totals_json
      FROM scoped_weeks
  ), page AS (
    SELECT jsonb_build_object('id', w.id, 'person_id', w.person_id, 'display_name', w.display_name,
             'week_start', w.week_start, 'state', w.state,
             'linkage', jsonb_build_object('project_ref', w.project_ref, 'plan_item_ref', w.plan_item_ref,
               'pmo_request_ref', w.pmo_request_ref, 'responsible_ref', w.responsible_ref, 'due_date', w.due_date)) AS item
      FROM scoped_weeks w ORDER BY w.week_start DESC LIMIT 500
  )
  SELECT (SELECT totals_json FROM tot),
         coalesce((SELECT jsonb_agg(item ORDER BY item ->> 'week_start' DESC) FROM page), '[]'::jsonb)
    INTO sheet_tot_json, sheets_json;
  RETURN jsonb_build_object('perspective', p_perspective, 'project_id', p_project_id,
    'from', f, 'to', t, 'totals', tot_json, 'items', items_json,
    'timesheets', jsonb_build_object('totals', sheet_tot_json, 'items', sheets_json));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.attendance_pmo_linkage_set(text,uuid,uuid,uuid,text,uuid,date)',
    'public.attendance_pmo_register(text,uuid,date,date,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
  -- The register door reads the linkage and project rows as the definer owner; no table grant widens.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT ON public.projects, public.project_members, public.sites, public.users, public.task_instances, public.time_entries, public.timesheet_weeks TO pmis_definer;
    GRANT SELECT, UPDATE ON public.attendance_entries, public.timesheet_weeks TO pmis_definer;
  END IF;
END $$;
