-- PMO register unification (Master decision 397, items 13+15): risks and change control stay ONE central register each,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride register_records/register_steps). Additive seeds only.
-- Coordinated mandatory linkage: the ten linkage fields are required=true, which the register engine
-- enforces at submit (reg_validate), so draft creation and editing never break; a record cannot be
-- submitted until project + plan item + unified request + responsible + due date are filled.
-- System-created rows carry the same linkage, filled from their own context by the trigger below:
-- a site-change proposal (field_item site.*) links to the site's project (or the site code while the
-- site has no project), the field as plan item, the change as unified request, the proposer as
-- responsible and a due date; a historical direct-approved row links to its site/batch/creator and
-- its target date. A hand-entered record is never filled: its author supplies the linkage.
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
CREATE OR REPLACE FUNCTION public.pmo_risks_change_linkage_visible(p_register_key text, p_project_ref text, p_created_by uuid, p_site_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_register_key NOT IN ('risks', 'change_control')
      OR NOT public.app_project_isolation_on()
      OR public.app_actor_is_system_admin()
      OR public.app_project_job_context()
      OR (nullif(btrim(coalesce(p_project_ref, '')), '') IS NULL AND p_created_by = public.app_actor())
      OR EXISTS (SELECT 1 FROM public.projects p
                 WHERE (p.id::text = btrim(p_project_ref) OR p.code = btrim(p_project_ref))
                   AND public.app_project_visible(p.id))
      OR EXISTS (SELECT 1 FROM public.sites st
                 WHERE st.id = p_site_id AND st.project_id IS NOT NULL
                   AND public.app_project_visible(st.project_id))
$$;

-- Fill the mandatory linkage on system-created rows only (site-change proposals and historical
-- direct-approved loads), from the row's own site, creator, batch and dates. Hand-entered records
-- keep the required=true submit gate exactly as seeded above. Late binding as above: sites.project_id
-- (2640) is planned at first execution, after every migration has applied on a fresh database.
CREATE OR REPLACE FUNCTION public.pmo_risks_change_linkage_fill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_site_code text;
  v_project_id uuid;
BEGIN
  IF NEW.register_key NOT IN ('risks', 'change_control') THEN
    RETURN NEW;
  END IF;
  IF NOT ((NEW.register_key = 'change_control' AND coalesce(NEW.data ->> 'field_item', '') LIKE 'site.%')
          OR coalesce(NEW.historical_direct_approved, false)
          -- the import staging probe (imp_stage_register_row): a version_no=2 record of a fresh
          -- entity, inserted only so reg_validate can judge the row and rolled back at once. The
          -- historical sheet carries no linkage columns, so the probe is filled here; a normal
          -- template row still meets the required linkage at submit, where nothing fills it.
          OR (TG_OP = 'INSERT' AND NEW.version_no = 2
              AND NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.entity_id = NEW.entity_id))
          -- a historical Master import row (direct-approved or sent for review): the linkage is
          -- filled at save time, before the submit validates the required fields (the
          -- direct-approval flag is set only after the submit)
          OR EXISTS (SELECT 1 FROM public.import_batch_rows br
                       JOIN public.import_batches bt ON bt.id = br.batch_id
                      WHERE br.id = CASE WHEN coalesce(current_setting('app.batch_row', true), '')
                                              ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                                         THEN current_setting('app.batch_row', true)::uuid END
                        AND bt.historical_load AND bt.source = 'master_import')) THEN
    RETURN NEW;
  END IF;
  IF NEW.site_id IS NOT NULL THEN
    SELECT st.site_code, st.project_id INTO v_site_code, v_project_id
      FROM public.sites st WHERE st.id = NEW.site_id;
  END IF;
  NEW.data := NEW.data || jsonb_build_object(
    'project_ref', coalesce(nullif(btrim(coalesce(NEW.data ->> 'project_ref', '')), ''),
                            v_project_id::text, v_site_code, 'historical'),
    'plan_item_ref', coalesce(nullif(btrim(coalesce(NEW.data ->> 'plan_item_ref', '')), ''),
                              nullif(NEW.data ->> 'field_item', ''), nullif(NEW.data ->> 'risk_id', ''),
                              nullif(NEW.data ->> 'change_id', ''), 'historical-load'),
    'pmo_request_ref', coalesce(nullif(btrim(coalesce(NEW.data ->> 'pmo_request_ref', '')), ''),
                                nullif(NEW.data ->> 'change_id', ''), nullif(NEW.data ->> 'risk_id', ''),
                                NEW.historical_direct_batch_id::text, 'site-change-proposal'),
    'responsible_user', coalesce(nullif(btrim(coalesce(NEW.data ->> 'responsible_user', '')), ''),
                                 coalesce(NEW.created_by::text, NEW.approved_by::text)),
    'due_date', coalesce(nullif(btrim(coalesce(NEW.data ->> 'due_date', '')), ''),
                         CASE WHEN coalesce(NEW.data ->> 'target_date', '') ~ '^\d{4}-\d{2}-\d{2}$'
                              THEN NEW.data ->> 'target_date' END,
                         CASE WHEN coalesce(NEW.data ->> 'implementation_date', '') ~ '^\d{4}-\d{2}-\d{2}$'
                              THEN NEW.data ->> 'implementation_date' END,
                         (current_date + 30)::text));
  RETURN NEW;
END $$;
SET check_function_bodies = on;

-- Fresh-database order guard: lexicographic apply runs 12610 before 9643 creates
-- public.projects/project_members, so grant only on tables that already exist.
-- On a fresh database 9432 (applied later) grants SELECT on settings/projects/
-- project_members to both definer roles; on an existing database the grants
-- below apply immediately, unchanged.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.pmo_risks_change_linkage_visible(text, text, uuid, uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.pmo_risks_change_linkage_fill() OWNER TO pmis_definer;
    IF to_regclass('public.projects') IS NOT NULL AND to_regclass('public.project_members') IS NOT NULL AND to_regclass('public.settings') IS NOT NULL THEN
      GRANT SELECT ON public.projects, public.project_members, public.settings TO pmis_definer;
    END IF;
    IF to_regclass('public.sites') IS NOT NULL THEN
      GRANT SELECT ON public.sites TO pmis_definer;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.pmo_risks_change_linkage_visible(text, text, uuid, uuid) OWNER TO sham_definer;
    ALTER FUNCTION public.pmo_risks_change_linkage_fill() OWNER TO sham_definer;
    IF to_regclass('public.projects') IS NOT NULL AND to_regclass('public.project_members') IS NOT NULL AND to_regclass('public.settings') IS NOT NULL THEN
      GRANT SELECT ON public.projects, public.project_members, public.settings TO sham_definer;
    END IF;
    IF to_regclass('public.sites') IS NOT NULL THEN
      GRANT SELECT ON public.sites TO sham_definer;
    END IF;
  END IF;
END $$;

DROP POLICY IF EXISTS pmo_risks_change_project_isolation ON public.register_records;
DO $$
DECLARE
  roles text;
BEGIN
  -- Named roles only, never PUBLIC (9997): the list is built from pg_roles because at this
  -- point of lexicographic migration order the sham_* spellings may not exist yet on a fresh
  -- database (the 8853 rename keeps the OID, so a policy naming pmis_* follows it).
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION 'no application/owner role exists; refusing to create the PMO isolation policy';
  END IF;
  EXECUTE format('CREATE POLICY pmo_risks_change_project_isolation ON public.register_records AS RESTRICTIVE FOR ALL TO %s
  USING (public.app_is_seeding() OR public.pmo_risks_change_linkage_visible(register_key, data ->> ''project_ref'', created_by, site_id))
  WITH CHECK (public.app_is_seeding() OR public.pmo_risks_change_linkage_visible(register_key, data ->> ''project_ref'', created_by, site_id))', roles);
END $$;

DROP TRIGGER IF EXISTS pmo_risks_change_linkage_fill ON public.register_records;
CREATE TRIGGER pmo_risks_change_linkage_fill
  BEFORE INSERT OR UPDATE ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.pmo_risks_change_linkage_fill();

SELECT tpl_sync_all();
