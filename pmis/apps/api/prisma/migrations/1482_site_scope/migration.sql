-- 1482_site_scope (contract 0.15.1482, VIS-1): the site scope of each role. Mirror: db/sql/1482_site_scope.sql (kept byte-identical).
--
-- WHAT THIS PART ADDS: the ui.features section site_scope (patched in place like 1076): per role code 'all' (every site of the role's regions) or 'assigned'
-- (only the sites assigned to the person in the Daily Plan),. The seed makes the two Site Engineer roles 'assigned'.
-- THE RULE (approved by the owner, relayed by main 2026-12-01 19:01): for a person whose roles are ALL set to 'assigned' (and who is not a System Admin) the read and write
-- policies of the site tables also require an active assignment on the site, and the active assignee holds the entry level of the tasks of the assignment's stage:
--   1. app_user_site_scoped(user), app_site_scoped(): the per-role setting applied to the roles the person holds now.
--   2. app_assignment_stage(row): the earliest stage of the site that still had unfinished tasks on the row's plan date (derived, nothing stored).
--   3. app_assignment_active(row): the row is assigned, not removed, the latest assigned row of the site, and its stage still has an unfinished task.
--   4. app_assigned_site(site), app_assignment_covers(row, task): the doors of the policies and of wf_eligible.
--   5. The policies rls_select, rls_insert, rls_update and rls_delete of the site tables get the extra condition, patched in place from pg_policies (idempotent).
--   6. wf_eligible gets one more branch: the active assignee, for the entry level of a task of the assignment's stage, patched in place (idempotent).
-- Roles set to 'all' behave exactly as before. No table, column or table grant is added; the EXECUTE grants are in the block marked GRANTS at the end.
-- Additive. SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

-- ui.features: add the section site_scope to the seed and the validator, in place and idempotently (the pattern of migration 1076).
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"site_scope": {"role_modes": {"SITE_ENG_CW": "assigned", "SITE_ENG_TE": "assigned"}}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''site_scope'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'site_scope';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/site_scope', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('role_modes') THEN errs := errs || public.reg_err_item('/sections/site_scope/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk = 'role_modes' THEN
          IF jsonb_typeof(s -> kk) <> 'object' THEN errs := errs || public.reg_err_item('/sections/site_scope/role_modes', 'invalid', 'An object of role code and mode.');
          ELSIF EXISTS (SELECT 1 FROM jsonb_each(s -> kk) e WHERE jsonb_typeof(e.value) <> 'string' OR e.value #>> '{}' NOT IN ('all', 'assigned')) THEN errs := errs || public.reg_err_item('/sections/site_scope/role_modes', 'invalid', 'all or assigned.');
          END IF;
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"site_scope"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/site_scope' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The rule
-- ---------------------------------------------------------------------------------------------------------------------
-- Mode of each role (role code -> 'all' | 'assigned'): the saved ui.features section, else the default (the two Site Engineer roles are assigned).
CREATE OR REPLACE FUNCTION public.app_site_scope_modes() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value -> 'sections' -> 'site_scope' -> 'role_modes' FROM public.settings WHERE key = 'ui.features'),
                  '{"SITE_ENG_CW": "assigned", "SITE_ENG_TE": "assigned"}'::jsonb) $$;

-- True when the person holds at least one active role assignment, is not a System Admin, and every role held is set to 'assigned'.
CREATE OR REPLACE FUNCTION public.app_user_site_scoped(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_user IS NOT NULL
     AND NOT public.app_user_is_system_admin(p_user)
     AND EXISTS (SELECT 1 FROM public.user_role_assignments ua WHERE ua.user_id = p_user AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now()))
     AND NOT EXISTS (SELECT 1 FROM public.user_role_assignments ua JOIN public.roles r ON r.id = ua.role_id
                      WHERE ua.user_id = p_user AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
                        AND coalesce(public.app_site_scope_modes() ->> r.code, 'all') <> 'assigned') $$;

CREATE OR REPLACE FUNCTION public.app_site_scoped() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_user_site_scoped(public.app_actor()) $$;

-- The stage of an assignment: the earliest stage of the site with a task unfinished on the plan date of the row (not approved, na or skipped then).
CREATE OR REPLACE FUNCTION public.app_assignment_stage(p_row uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT sd.id
    FROM public.daily_plan_rows r
    JOIN public.daily_plans dp ON dp.id = r.plan_id
    JOIN public.task_instances ti ON ti.site_id = r.site_id
    JOIN public.task_definitions td ON td.id = ti.task_def_id
    JOIN public.stage_definitions sd ON sd.id = td.stage_id
   WHERE r.id = p_row AND NOT ti.is_na AND ti.state NOT IN ('na', 'skipped')
     AND (ti.state <> 'approved' OR ti.approved_date >= dp.plan_date)
   ORDER BY sd.seq
   LIMIT 1 $$;

-- Active: assigned, not removed, the latest assigned row of the site, and its stage still has an unfinished task.
CREATE OR REPLACE FUNCTION public.app_assignment_active(p_row uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.daily_plan_rows r
      JOIN public.daily_plans dp ON dp.id = r.plan_id
     WHERE r.id = p_row AND r.assignee_user_id IS NOT NULL AND NOT r.removed
       AND NOT EXISTS (SELECT 1 FROM public.daily_plan_rows r2 JOIN public.daily_plans dp2 ON dp2.id = r2.plan_id
                        WHERE r2.site_id = r.site_id AND r2.assignee_user_id IS NOT NULL AND NOT r2.removed AND r2.id <> r.id
                          AND (dp2.plan_date, r2.updated_at, r2.id) > (dp.plan_date, r.updated_at, r.id))
       AND EXISTS (SELECT 1
                     FROM public.task_instances ti
                     JOIN public.task_definitions td ON td.id = ti.task_def_id
                    WHERE ti.site_id = r.site_id AND td.stage_id = public.app_assignment_stage(r.id)
                      AND NOT ti.is_na AND ti.state NOT IN ('approved', 'na', 'skipped'))) $$;

-- The actor has an active assignment on the site.
CREATE OR REPLACE FUNCTION public.app_assigned_site(p_site uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_site IS NOT NULL AND EXISTS (SELECT 1 FROM public.daily_plan_rows r
                                         WHERE r.site_id = p_site AND r.assignee_user_id = public.app_actor() AND public.app_assignment_active(r.id)) $$;

-- The row's assignment is active and the task belongs to its stage.
CREATE OR REPLACE FUNCTION public.app_assignment_covers(p_row uuid, p_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_assignment_active(p_row)
     AND EXISTS (SELECT 1 FROM public.daily_plan_rows r
                   JOIN public.task_instances ti ON ti.site_id = r.site_id AND ti.id = p_task
                   JOIN public.task_definitions td ON td.id = ti.task_def_id
                  WHERE r.id = p_row AND td.stage_id = public.app_assignment_stage(r.id)) $$;

CREATE INDEX IF NOT EXISTS daily_plan_rows_assignee_idx ON public.daily_plan_rows (assignee_user_id) WHERE assignee_user_id IS NOT NULL;

-- The policies of the site tables, patched in place: the extra condition is added to the existing expression once (sites by id, the others by site_id).
DO $$
DECLARE t text; pol record; cond text; q text; w text; cmd text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sites', 'task_instances', 'snags', 'issues', 'document_slots', 'baseline_entries', 'rf_design_records', 'acquisition_candidates',
                           'procurement_records', 'gecol_records', 'hlc_records', 'permit_records', 'warehouse_site_qty', 'quality_inspections',
                           'readiness_handover', 'as_built_records'] LOOP
    IF t <> 'sites' AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t AND column_name = 'site_id') THEN
      RAISE EXCEPTION 'table % has no site_id, the site scope cannot be applied', t;
    END IF;
    cond := format('(NOT (SELECT public.app_site_scoped()) OR public.app_assigned_site(%s))', CASE WHEN t = 'sites' THEN 'id' ELSE 'site_id' END);
    FOR pol IN SELECT policyname, cmd AS c, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname IN ('rls_select', 'rls_insert', 'rls_update', 'rls_delete') LOOP
      q := pol.qual; w := pol.with_check;
      IF coalesce(q, '') LIKE '%app_site_scoped%' OR coalesce(w, '') LIKE '%app_site_scoped%' THEN CONTINUE; END IF;
      IF q IS NOT NULL AND w IS NOT NULL THEN
        EXECUTE format('ALTER POLICY %I ON public.%I USING ((%s) AND %s) WITH CHECK ((%s) AND %s)', pol.policyname, t, q, cond, w, cond);
      ELSIF q IS NOT NULL THEN
        EXECUTE format('ALTER POLICY %I ON public.%I USING ((%s) AND %s)', pol.policyname, t, q, cond);
      ELSIF w IS NOT NULL THEN
        EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK ((%s) AND %s)', pol.policyname, t, w, cond);
      END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND (qual LIKE '%app_site_scoped%' OR with_check LIKE '%app_site_scoped%')) THEN
      RAISE EXCEPTION 'table % has no policy to extend', t;
    END IF;
  END LOOP;
END $$;

-- wf_eligible: the active assignee holds the entry level of the tasks of the assignment's stage (one more branch, patched in place, once).
DO $$
DECLARE def text;
  marker text := E'  )\n  SELECT ex.uid, (array_agg(ex.gid) FILTER (WHERE ex.gid IS NOT NULL))[1]';
  branch text := E'    UNION ALL\n    SELECT pr.assignee_user_id, NULL::uuid FROM public.daily_plan_rows pr\n      WHERE p_kind = ''entry'' AND public.app_user_site_scoped(pr.assignee_user_id) AND public.app_assignment_covers(pr.id, p_task)\n';
BEGIN
  def := pg_get_functiondef('public.wf_eligible(uuid, text)'::regprocedure);
  IF position('app_assignment_covers' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'wf_eligible() has no expected tail to patch'; END IF;
    EXECUTE replace(def, marker, branch || marker);
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- GRANTS (marked block): owner pmis_definer, PUBLIC revoked, EXECUTE to pmis_definer and, for the functions the row-level policies call as the caller, to pmis_app.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app_site_scope_modes()', 'app_user_site_scoped(uuid)', 'app_site_scoped()', 'app_assignment_stage(uuid)', 'app_assignment_active(uuid)',
                           'app_assigned_site(uuid)', 'app_assignment_covers(uuid, uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_site_scoped(), public.app_assigned_site(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_scope_applied', 'workflow', NULL, jsonb_build_object('tables', 16, 'default_assigned_roles', jsonb_build_array('SITE_ENG_CW', 'SITE_ENG_TE')),
        'VIS-1 (migration 1482): per-role assigned-sites scope, default for the Site Engineer roles.');
