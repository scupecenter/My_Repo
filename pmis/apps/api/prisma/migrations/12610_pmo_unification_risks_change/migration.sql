-- PMO register unification (Master decision 397, items 13+15): risks and change control stay ONE central register each,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride register_records/register_steps). Additive seeds only.
-- Coordinated mandatory linkage: the ten linkage fields are required=true, which the register engine
-- enforces at submit (reg_validate), so draft creation and editing never break; a record cannot be
-- submitted until project + plan item + unified request + responsible + due date are filled.
-- Coordinated isolation: a restrictive policy narrows risks/change_control rows by their project_ref
-- (project id or code) when project isolation is on, so a site-less risk cannot leak across projects;
-- an unlinked draft stays visible to its creator only. PMO/admin and job contexts keep full allowed read.
-- Mirror: apps/api/prisma/migrations/12610_pmo_unification_risks_change/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true}}'::jsonb
WHERE register_key IN ('risks','change_control');

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('risks', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, true, 'PMO unification', 901, NULL),
  ('risks', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', true, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('risks', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', true, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('risks', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('risks', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('change_control', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, true, 'PMO unification', 901, NULL),
  ('change_control', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', true, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('change_control', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', true, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('change_control', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('change_control', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, false, 'PMO unification', 905, NULL)
ON CONFLICT (register_key, code) DO UPDATE SET required = true, in_list = EXCLUDED.in_list;


-- Project isolation for the PMO linkage (decision 397): risks are site-less, so the site-based
-- project_isolation policy (9432) cannot narrow them; narrow by project_ref instead. Restrictive
-- only: it can narrow the region policies, never widen them. Fails closed on an unknown project_ref
-- for a non-admin, and an unlinked draft is visible to its creator only, so creation never breaks
-- and nothing leaks before the mandatory linkage is filled at submit.
-- Late binding (the 12083/12085 pattern): the fresh-database gate applies migrations in
-- lexicographic order, so 12610 runs before 9432 defines app_project_isolation_on(),
-- app_project_job_context() and app_project_visible(); the body is validated after all
-- migrations are applied, and the policy below references only this function and the
-- early app_is_seeding() (002).
SET check_function_bodies = off;
CREATE OR REPLACE FUNCTION public.pmo_risks_change_linkage_visible(p_register_key text, p_project_ref text, p_created_by uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_register_key NOT IN ('risks', 'change_control')
      OR NOT public.app_project_isolation_on()
      OR public.app_actor_is_system_admin()
      OR public.app_project_job_context()
      OR (nullif(btrim(coalesce(p_project_ref, '')), '') IS NULL AND p_created_by = public.app_actor())
      OR EXISTS (SELECT 1 FROM public.projects p
                 WHERE (p.id::text = btrim(p_project_ref) OR p.code = btrim(p_project_ref))
                   AND public.app_project_visible(p.id))
$$;
SET check_function_bodies = on;

-- Fresh-database order guard: lexicographic apply runs 12610 before 9643 creates
-- public.projects/project_members, so grant only on tables that already exist.
-- On a fresh database 9432 (applied later) grants SELECT on settings/projects/
-- project_members to both definer roles; on an existing database the grants
-- below apply immediately, unchanged.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.pmo_risks_change_linkage_visible(text, text, uuid) OWNER TO pmis_definer;
    IF to_regclass('public.projects') IS NOT NULL AND to_regclass('public.project_members') IS NOT NULL AND to_regclass('public.settings') IS NOT NULL THEN
      GRANT SELECT ON public.projects, public.project_members, public.settings TO pmis_definer;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    IF to_regclass('public.projects') IS NOT NULL AND to_regclass('public.project_members') IS NOT NULL AND to_regclass('public.settings') IS NOT NULL THEN
      GRANT SELECT ON public.projects, public.project_members, public.settings TO sham_definer;
    END IF;
  END IF;
END $$;

DROP POLICY IF EXISTS pmo_risks_change_project_isolation ON public.register_records;
CREATE POLICY pmo_risks_change_project_isolation ON public.register_records AS RESTRICTIVE FOR ALL
  USING (public.app_is_seeding() OR public.pmo_risks_change_linkage_visible(register_key, data ->> 'project_ref', created_by))
  WITH CHECK (public.app_is_seeding() OR public.pmo_risks_change_linkage_visible(register_key, data ->> 'project_ref', created_by));

SELECT tpl_sync_all();
