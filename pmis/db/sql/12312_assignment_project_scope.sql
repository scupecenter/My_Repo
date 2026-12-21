-- 12312_assignment_project_scope: project dimension of a role assignment (one register, two perspectives).
-- Additive and fail closed: existing assignments keep all_projects = false with no project rows, so they see no
-- project-scoped record until an admin names their projects in Settings. No silent retroactive grant.
-- Mirror: db/sql/12312_assignment_project_scope.sql (kept byte-identical).

ALTER TABLE user_role_assignments ADD COLUMN all_projects boolean NOT NULL DEFAULT false;
-- True only for assignments whose project scope was set through idm_assign/idm_update_assignment after this
-- migration; the deferred scope check then refuses an active row with no project scope at commit. Pre-existing
-- rows stay unenforced (but fail closed in every project filter) so ending/editing them is never blocked.
ALTER TABLE user_role_assignments ADD COLUMN project_scope_enforced boolean NOT NULL DEFAULT false;

-- Lexicographic order: 12312 replays before 2640 creates projects, so the
-- project foreign keys bind only where projects already exists; 9981
-- (assignment_project_scope_late_binding) installs them on a fresh install.
CREATE TABLE user_role_assignment_projects (
  assignment_id uuid NOT NULL REFERENCES user_role_assignments(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  PRIMARY KEY (assignment_id, project_id)
);
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_assignment_projects_project_id_fkey') THEN
    ALTER TABLE public.user_role_assignment_projects
      ADD CONSTRAINT user_role_assignment_projects_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE RESTRICT;
  END IF;
END $$;
CREATE INDEX user_role_assignment_projects_project_idx ON user_role_assignment_projects (project_id);

-- The project a notification points at (same dimension as region_id/module_key, 0040):
-- the inbox hides it when the caller no longer holds that project for its module, so an
-- excluded project leaks neither the notice nor its unread count. NULL = personal /
-- no project, visible as before.
ALTER TABLE notifications ADD COLUMN project_id uuid;
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_project_id_fkey') THEN
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX notifications_project_idx ON notifications (project_id) WHERE project_id IS NOT NULL;

-- Session value, mirroring app_resolve_region_ids, but tuple-bound: the caller names the
-- (module, action) and only assignments granting that exact pair count (profile grant, module
-- scope and project scope of the SAME assignment row; rights never union across assignments).
-- There is deliberately no module-less form: a general session value would leak an action
-- granted on one project into another. '*' = System Admin only; 'uuid,uuid' = named projects
-- intersected with project membership, plus -- for an all_projects assignment -- the projects
-- of the portfolios the person is an explicit member of (pmo_portfolio_members: the delegated
-- portfolio exception, bounded by that portfolio, never every project and never inferred from
-- a role name); '' = none (fail closed).
-- Usage by the API, once per transaction and module:
--   SELECT set_config('app.project_ids', app_resolve_project_ids($1, $2, $3), true);
CREATE OR REPLACE FUNCTION app_resolve_project_ids(p_user uuid, p_module text, p_action "PermissionAction") RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE projs uuid[];
BEGIN
  IF public.app_user_is_system_admin(p_user) THEN RETURN '*'; END IF;
  WITH act AS (
    SELECT a.id, a.all_projects
    FROM public.user_role_assignments a
    JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL
    JOIN public.roles r ON r.id = a.role_id AND r.is_active
    WHERE a.user_id = p_user AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
      AND EXISTS (SELECT 1 FROM public.user_role_assignment_profiles ap
                  JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                  JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = p_action
                  WHERE ap.assignment_id = a.id AND (p_module = g.module_key OR p_module LIKE g.module_key || '.%')
                    AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                                   WHERE m.assignment_id = a.id AND m.module_key = split_part(g.module_key, '.', 1))))
  )
  SELECT coalesce(array_agg(DISTINCT pid), ARRAY[]::uuid[]) INTO projs FROM (
    SELECT p.project_id AS pid FROM public.user_role_assignment_projects p
      JOIN act ON act.id = p.assignment_id
      JOIN public.project_members pm ON pm.project_id = p.project_id AND pm.user_id = p_user
    UNION
    SELECT pp.project_id FROM act
      JOIN public.pmo_portfolio_members m ON m.user_id = p_user
      JOIN public.pmo_portfolio_projects pp ON pp.portfolio_id = m.portfolio_id
      WHERE act.all_projects
  ) s;
  RETURN coalesce((SELECT string_agg(x::text, ',') FROM unnest(projs) x), '');
END $$;

-- Deferred scope check, extended with the project dimension (regions/modules rules unchanged from 0004).
CREATE OR REPLACE FUNCTION assignment_scope_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE aid uuid; a user_role_assignments%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME = 'user_role_assignments' THEN aid := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN aid := OLD.assignment_id;
  ELSE aid := NEW.assignment_id;
  END IF;
  SELECT * INTO a FROM user_role_assignments WHERE id = aid;
  IF NOT FOUND OR (a.valid_to IS NOT NULL AND a.valid_to <= now()) THEN RETURN NULL; END IF;
  IF NOT a.all_regions AND NOT EXISTS (SELECT 1 FROM user_role_assignment_regions WHERE assignment_id = aid) THEN
    RAISE EXCEPTION 'assignment % needs all_regions = true or at least one region', aid USING ERRCODE = 'check_violation';
  END IF;
  IF NOT a.all_modules AND NOT EXISTS (SELECT 1 FROM user_role_assignment_modules WHERE assignment_id = aid) THEN
    RAISE EXCEPTION 'assignment % needs all_modules = true or at least one module', aid USING ERRCODE = 'check_violation';
  END IF;
  IF a.project_scope_enforced AND NOT a.all_projects
     AND NOT EXISTS (SELECT 1 FROM user_role_assignment_projects WHERE assignment_id = aid) THEN
    RAISE EXCEPTION 'assignment % needs all_projects = true or at least one project', aid USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER user_role_assignment_projects_scope AFTER DELETE OR UPDATE ON user_role_assignment_projects
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assignment_scope_check();

-- Membership AND scoped assignment (decision 429): authority is the intersection of
-- project_members with the assignment's named projects, never either alone.
-- Tuple rule (decision B3) extended to projects: an assignment counts only for its own modules, profile grants
-- and projects together; rights never union across assignments (edit on project A never leaks to project B).
-- NULL = every project (System Admin only); empty array = none. An all_projects assignment
-- is the explicit delegated portfolio exception: it adds exactly the projects of the
-- portfolios the person is an explicit member of (pmo_portfolio_members), bounded by those
-- portfolios -- never every project, never inferred from a role name, and membership of a
-- project outside the portfolio grants nothing through it. A delegation carries no project dimension, so it never widens the project filter:
-- the delegate's own assignment projects are the intersection ceiling.
CREATE OR REPLACE FUNCTION app_actor_project_filter(p_module text, p_action "PermissionAction") RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); projs uuid[];
BEGIN
  IF a IS NULL THEN RETURN ARRAY[]::uuid[]; END IF;
  IF public.app_user_is_system_admin(a) THEN RETURN NULL; END IF;
  WITH act AS (
    SELECT ua.id, ua.all_projects FROM public.user_role_assignments ua
    JOIN public.users u ON u.id = ua.user_id AND u.status = 'active' AND u.deleted_at IS NULL
    JOIN public.roles r ON r.id = ua.role_id AND r.is_active
    WHERE ua.user_id = a AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
      AND EXISTS (SELECT 1 FROM public.user_role_assignment_profiles ap
                  JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                  JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = p_action
                  WHERE ap.assignment_id = ua.id AND (p_module = g.module_key OR p_module LIKE g.module_key || '.%')
                    AND (ua.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                                   WHERE m.assignment_id = ua.id AND m.module_key = split_part(g.module_key, '.', 1))))
  )
  SELECT coalesce(array_agg(DISTINCT pid), ARRAY[]::uuid[]) INTO projs FROM (
    SELECT p.project_id AS pid FROM public.user_role_assignment_projects p
      JOIN act ON act.id = p.assignment_id
      -- membership AND scoped assignment: naming a project the person is not a
      -- member of grants nothing there; membership alone grants no module right.
      JOIN public.project_members pm ON pm.project_id = p.project_id AND pm.user_id = a
    UNION
    -- explicit delegated portfolio authority: bounded to the projects of the
    -- portfolios this person was explicitly made a member of.
    SELECT pp.project_id FROM act
      JOIN public.pmo_portfolio_members m ON m.user_id = a
      JOIN public.pmo_portfolio_projects pp ON pp.portfolio_id = m.portfolio_id
      WHERE act.all_projects
  ) s;
  RETURN projs;
END $$;

-- The one visibility door every central register uses for list, totals, export, search and direct links:
-- a record of an excluded project is absent (callers answer 404, never a revealing 403).
CREATE OR REPLACE FUNCTION app_assignment_project_visible(p_project uuid, p_module text, p_action "PermissionAction") RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_project IS NOT NULL
     AND (public.app_actor_project_filter(p_module, p_action) IS NULL
          OR p_project = ANY (public.app_actor_project_filter(p_module, p_action)))
$$;

-- all_projects is explicit delegated portfolio authority, never inferred from a role
-- name/code: it may be set only for a person who is an explicit member of at least one
-- portfolio (pmo_portfolio_members), and it then reaches exactly that portfolio's
-- projects. A PMO-titled role without the delegation is refused, and so is any other
-- role with it missing; the delegation row is the authority, not the position name.
CREATE OR REPLACE FUNCTION app_assert_all_projects_portfolio(p_user uuid, p_all_projects boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT coalesce(p_all_projects, false) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_members WHERE user_id = p_user) THEN
    RAISE EXCEPTION 'all_projects needs an explicit portfolio delegation (portfolio membership) for this person'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- Delegate ceiling for projects: a non-System-Admin may grant only projects inside their own filter, and
-- all_projects only when their own filter is unrestricted.
CREATE OR REPLACE FUNCTION app_assert_project_grant_within_actor(p_all_projects boolean, p_projects uuid[], p_action "PermissionAction") RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pf uuid[]; pr uuid;
BEGIN
  IF public.app_actor_is_system_admin() THEN RETURN; END IF;
  pf := public.app_actor_project_filter('assignments', p_action);
  IF pf IS NULL THEN RETURN; END IF;
  IF coalesce(p_all_projects, false) THEN
    RAISE EXCEPTION 'you cannot grant all projects: you do not hold all projects yourself' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOREACH pr IN ARRAY coalesce(p_projects, ARRAY[]::uuid[]) LOOP
    IF NOT (pr = ANY (pf)) THEN RAISE EXCEPTION 'project % is outside your own project scope', pr USING ERRCODE = 'insufficient_privilege'; END IF;
  END LOOP;
END $$;

-- idm_assign with the project dimension. The 0009 signature remains in place (project scope unset =
-- fail closed), so existing callers keep working and grant no project by accident.
CREATE OR REPLACE FUNCTION idm_assign(p_user uuid, p_role uuid, p_level "PermissionLevel", p_team "TeamKind", p_valid_from timestamptz, p_valid_to timestamptz,
  p_is_primary boolean, p_all_regions boolean, p_regions int[], p_all_modules boolean, p_modules text[], p_profiles uuid[],
  p_all_projects boolean, p_projects uuid[], p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.idm_actor('assignments', 'create'); aid uuid;
BEGIN
  PERFORM public.idm_need_reason(p_reason);
  IF p_user = a THEN RAISE EXCEPTION 'you cannot assign roles to yourself' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.idm_assert_user_change_allowed(p_user);
  IF NOT EXISTS (SELECT 1 FROM public.roles WHERE id = p_role AND is_active) THEN RAISE EXCEPTION 'role not found or inactive'; END IF;
  PERFORM public.app_assert_all_projects_portfolio(p_user, p_all_projects);
  PERFORM public.app_assert_project_grant_within_actor(p_all_projects, p_projects, 'create');
  INSERT INTO public.user_role_assignments (user_id, role_id, permission_level, team, valid_from, valid_to, is_primary, all_regions, all_modules,
                                            all_projects, project_scope_enforced, assigned_by)
  VALUES (p_user, p_role, coalesce(p_level, 'view'), coalesce(p_team, 'none'), coalesce(p_valid_from, now()), p_valid_to, coalesce(p_is_primary, false),
          coalesce(p_all_regions, false), coalesce(p_all_modules, false),
          coalesce(p_all_projects, false), p_all_projects IS NOT NULL OR p_projects IS NOT NULL, a) RETURNING id INTO aid;
  INSERT INTO public.user_role_assignment_regions SELECT aid, r FROM unnest(coalesce(p_regions, ARRAY[]::int[])) r;
  INSERT INTO public.user_role_assignment_modules SELECT aid, m FROM unnest(coalesce(p_modules, ARRAY[]::text[])) m;
  INSERT INTO public.user_role_assignment_profiles SELECT aid, pp FROM unnest(coalesce(p_profiles, ARRAY[]::uuid[])) pp;
  INSERT INTO public.user_role_assignment_projects SELECT aid, pr FROM unnest(coalesce(p_projects, ARRAY[]::uuid[])) pr;
  PERFORM public.idm_assert_assignment_within_actor(aid, 'create');
  PERFORM public.idm_audit('assignment_created', 'user_role_assignment', aid::text, NULL,
    jsonb_build_object('user', p_user, 'role', p_role, 'all_regions', p_all_regions, 'regions', p_regions, 'all_modules', p_all_modules,
                       'modules', p_modules, 'profiles', p_profiles, 'all_projects', p_all_projects, 'projects', p_projects), p_reason);
  RETURN aid;
END $$;

CREATE OR REPLACE FUNCTION idm_update_assignment(p_id uuid, p_level "PermissionLevel", p_team "TeamKind", p_valid_to timestamptz, p_all_regions boolean, p_regions int[],
  p_all_modules boolean, p_modules text[], p_profiles uuid[], p_all_projects boolean, p_projects uuid[], p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.idm_actor('assignments', 'edit'); o public.user_role_assignments%ROWTYPE;
BEGIN
  PERFORM public.idm_need_reason(p_reason);
  SELECT * INTO o FROM public.user_role_assignments WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'assignment not found'; END IF;
  IF o.user_id = a THEN RAISE EXCEPTION 'you cannot change your own assignments' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN
    PERFORM public.idm_assert_user_change_allowed(o.user_id);
    PERFORM public.idm_assignment_in_scope(p_id, 'assignments', 'edit');
    PERFORM public.idm_assert_assignment_within_actor(p_id, 'edit');
  END IF;
  -- An ended assignment is history: nobody, System Admin included, may revive it by
  -- moving its end date. A new grant is a new assignment row; the ended row and its
  -- audit trail stay exactly as they were.
  IF o.valid_to IS NOT NULL AND o.valid_to <= now() AND p_valid_to IS DISTINCT FROM o.valid_to THEN
    RAISE EXCEPTION 'an assignment that has already ended cannot be given a new end date; create a new assignment' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.app_assert_all_projects_portfolio(o.user_id, coalesce(p_all_projects, o.all_projects));
  PERFORM public.app_assert_project_grant_within_actor(coalesce(p_all_projects, o.all_projects),
    CASE WHEN p_projects IS NOT NULL THEN p_projects
         ELSE (SELECT coalesce(array_agg(project_id), ARRAY[]::uuid[]) FROM public.user_role_assignment_projects WHERE assignment_id = p_id) END, 'edit');
  UPDATE public.user_role_assignments SET permission_level = coalesce(p_level, permission_level), team = coalesce(p_team, team), valid_to = p_valid_to,
    all_regions = coalesce(p_all_regions, all_regions), all_modules = coalesce(p_all_modules, all_modules),
    all_projects = coalesce(p_all_projects, all_projects),
    project_scope_enforced = project_scope_enforced OR p_all_projects IS NOT NULL OR p_projects IS NOT NULL
  WHERE id = p_id;
  IF p_regions IS NOT NULL THEN
    DELETE FROM public.user_role_assignment_regions WHERE assignment_id = p_id;
    INSERT INTO public.user_role_assignment_regions SELECT p_id, r FROM unnest(p_regions) r;
  END IF;
  IF p_modules IS NOT NULL THEN
    DELETE FROM public.user_role_assignment_modules WHERE assignment_id = p_id;
    INSERT INTO public.user_role_assignment_modules SELECT p_id, m FROM unnest(p_modules) m;
  END IF;
  IF p_profiles IS NOT NULL THEN
    DELETE FROM public.user_role_assignment_profiles WHERE assignment_id = p_id;
    INSERT INTO public.user_role_assignment_profiles SELECT p_id, pp FROM unnest(p_profiles) pp;
  END IF;
  IF p_projects IS NOT NULL THEN
    DELETE FROM public.user_role_assignment_projects WHERE assignment_id = p_id;
    INSERT INTO public.user_role_assignment_projects SELECT p_id, pr FROM unnest(p_projects) pr;
  END IF;
  PERFORM public.idm_assert_assignment_within_actor(p_id, 'edit');
  PERFORM public.idm_audit('assignment_updated', 'user_role_assignment', p_id::text, to_jsonb(o),
    jsonb_build_object('regions', p_regions, 'modules', p_modules, 'profiles', p_profiles, 'all_regions', p_all_regions,
                       'all_modules', p_all_modules, 'all_projects', p_all_projects, 'projects', p_projects, 'valid_to', p_valid_to), p_reason);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_actor_project_filter(text,"PermissionAction")','app_assignment_project_visible(uuid,text,"PermissionAction")',
    'app_resolve_project_ids(uuid,text,"PermissionAction")',
    'app_assert_all_projects_portfolio(uuid,boolean)','app_assert_project_grant_within_actor(boolean,uuid[],"PermissionAction")',
    'idm_assign(uuid,uuid,"PermissionLevel","TeamKind",timestamptz,timestamptz,boolean,boolean,int[],boolean,text[],uuid[],boolean,uuid[],text)',
    'idm_update_assignment(uuid,"PermissionLevel","TeamKind",timestamptz,boolean,int[],boolean,text[],uuid[],boolean,uuid[],text)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_role_assignment_projects TO pmis_identity_owner;
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON public.projects TO pmis_identity_owner';
  END IF;
  IF to_regclass('public.project_members') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON public.project_members TO pmis_identity_owner';
  END IF;
  IF to_regclass('public.pmo_portfolio_members') IS NOT NULL
     AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON public.pmo_portfolio_members, public.pmo_portfolio_projects TO pmis_identity_owner';
  END IF;
END $$;

-- Identity child like user_role_assignment_regions/modules: no RLS by design
-- (0003_region_rls), classified in tools/rls-allowlist.txt and the
-- public-execute gate; writes only through the idm_* doors above, guarded by
-- the same backstop trigger and app-role revokes as its siblings.
CREATE TRIGGER a_idm_backstop BEFORE INSERT OR UPDATE OR DELETE ON user_role_assignment_projects
  FOR EACH ROW EXECUTE FUNCTION idm_backstop();
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON user_role_assignment_projects FROM sham_app, pmis_app';
  END IF;
END $$;

-- The definer doors above were created by the migration role and handed to
-- pmis_identity_owner, so the default-privileges revoke (0002) never applied
-- to them: revoke PUBLIC explicitly (0008 pattern) and grant EXECUTE only to
-- the app role for the doors the API calls. The app_assert_* helpers stay
-- internal to the identity owner (called from idm_assign/idm_update_assignment).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_actor_project_filter(text,"PermissionAction")','app_assignment_project_visible(uuid,text,"PermissionAction")',
    'app_assert_all_projects_portfolio(uuid,boolean)','app_assert_project_grant_within_actor(boolean,uuid[],"PermissionAction")',
    'idm_assign(uuid,uuid,"PermissionLevel","TeamKind",timestamptz,timestamptz,boolean,boolean,int[],boolean,text[],uuid[],boolean,uuid[],text)',
    'idm_update_assignment(uuid,"PermissionLevel","TeamKind",timestamptz,boolean,int[],boolean,text[],uuid[],boolean,uuid[],text)',
    'app_resolve_project_ids(uuid,text,"PermissionAction")'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'app_actor_project_filter(text,"PermissionAction")','app_assignment_project_visible(uuid,text,"PermissionAction")',
      'idm_assign(uuid,uuid,"PermissionLevel","TeamKind",timestamptz,timestamptz,boolean,boolean,int[],boolean,text[],uuid[],boolean,uuid[],text)',
      'idm_update_assignment(uuid,"PermissionLevel","TeamKind",timestamptz,boolean,int[],boolean,text[],uuid[],boolean,uuid[],text)',
      'app_resolve_project_ids(uuid,text,"PermissionAction")'
    ] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- The Financial Advisor project door (1221) also respects an enforced
-- project scope: an advisor assignment named for project A only is not a
-- disbursement holder for project B even when its region scope covers B.
-- Assignments whose project scope was never set through the idm doors keep
-- the 1221 region rule (no silent retroactive loss, no widening either).
SET check_function_bodies = off;
CREATE OR REPLACE FUNCTION pmo_financial_advisor_ids(p_project uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT a.user_id FROM public.user_role_assignments a
  JOIN public.roles r ON r.id = a.role_id
  JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  JOIN public.projects p ON p.id = p_project
  WHERE r.code = 'FIN_ADVISOR' AND r.is_active AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
    AND (a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rg
                                   WHERE rg.assignment_id = a.id AND rg.region_id = p.region_id))
    AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                   WHERE m.assignment_id = a.id AND m.module_key = 'financial_advances'))
    AND (NOT a.project_scope_enforced
         -- membership AND scoped assignment, or the explicit delegated portfolio
         -- exception bounded to that portfolio's projects; all_projects alone,
         -- without the portfolio delegation covering this project, grants nothing.
         OR (EXISTS (SELECT 1 FROM public.user_role_assignment_projects ap
                     WHERE ap.assignment_id = a.id AND ap.project_id = p_project)
             AND EXISTS (SELECT 1 FROM public.project_members pm
                         WHERE pm.project_id = p_project AND pm.user_id = a.user_id))
         OR (a.all_projects AND EXISTS (SELECT 1 FROM public.pmo_portfolio_members m
                     JOIN public.pmo_portfolio_projects pp ON pp.portfolio_id = m.portfolio_id
                     WHERE m.user_id = a.user_id AND pp.project_id = p_project)))
$$;
SET check_function_bodies = on;
REVOKE ALL ON FUNCTION pmo_financial_advisor_ids(uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.pmo_financial_advisor_ids(uuid) OWNER TO pmis_definer;
    GRANT EXECUTE ON FUNCTION public.pmo_financial_advisor_ids(uuid) TO pmis_definer;
    GRANT SELECT ON public.user_role_assignment_projects TO pmis_definer;
    IF to_regclass('public.project_members') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.project_members TO pmis_definer';
    END IF;
    IF to_regclass('public.pmo_portfolio_members') IS NOT NULL
       AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.pmo_portfolio_members, public.pmo_portfolio_projects TO pmis_definer';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_financial_advisor_ids(uuid) TO sham_definer;
    GRANT SELECT ON public.user_role_assignment_projects TO sham_definer;
    IF to_regclass('public.project_members') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.project_members TO sham_definer';
    END IF;
    IF to_regclass('public.pmo_portfolio_members') IS NOT NULL
       AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.pmo_portfolio_members, public.pmo_portfolio_projects TO sham_definer';
    END IF;
  END IF;
END $$;

-- Data reset classification (0151 pattern): without a decision row the
-- coverage guard of data_reset_core refuses every reset. The project rows
-- follow their assignment: KEEP unless the roles part is chosen, then
-- deleted with the other assignment children. The stored function texts are
-- patched in place (idempotent, anchor exactly once), never rebuilt.
DO $$
DECLARE def text; anchor text; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_role_assignment_projects''' IN def) = 0 THEN
    anchor := '(''user_role_assignment_profiles'', ''optional'', ''roles'', ''ARRAY[''''roles'''']''),';
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION '12312: data_reset_plan profiles anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, anchor || '
    (''user_role_assignment_projects'', ''optional'', ''roles'', ''ARRAY[''''roles'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''user_role_assignment_projects''' IN def) = 0 THEN
    anchor := '''user_role_assignment_modules'', ''user_role_assignment_profiles'',';
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION '12312: data_reset_core ident anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, anchor || ' ''user_role_assignment_projects'',');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.idm_data_reset_identity(text[],uuid[])'::regprocedure);
  IF position('user_role_assignment_projects' IN def) = 0 THEN
    anchor := 'DELETE FROM public.user_role_assignment_modules;';
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION '12312: idm_data_reset_identity anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, anchor || '
    DELETE FROM public.user_role_assignment_projects;');
    EXECUTE def;
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.user_role_assignment_projects TO pmis_reset_owner;
  END IF;
END $$;

-- notifications.project_id is filled at insert (never left to the writer): from the task's
-- site (task_instances.site_id -> sites.project_id) or, for a register notice, from the
-- record's site through the same link shape x_notification_scope (0040) reads for
-- region/module. A notice with no project source stays NULL = personal/global, visible
-- as before; a writer that knows the project may still set it explicitly (kept as given).
-- This is a second BEFORE INSERT trigger beside notifications_scope so the 0040 function
-- and its later revisions are never clobbered; the two fill disjoint columns.
CREATE OR REPLACE FUNCTION notifications_project_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m text[];
BEGIN
  IF NEW.project_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.task_id IS NOT NULL THEN
    SELECT s.project_id INTO NEW.project_id
      FROM public.task_instances t JOIN public.sites s ON s.id = t.site_id
     WHERE t.id = NEW.task_id;
  ELSIF NEW.link IS NOT NULL THEN
    m := regexp_match(NEW.link, '^/registers/([^/]+)/records/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$');
    IF m IS NOT NULL THEN
      SELECT s.project_id INTO NEW.project_id
        FROM public.register_records r JOIN public.sites s ON s.id = r.site_id
       WHERE r.id = m[2]::uuid AND r.register_key = m[1];
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notifications_project_scope BEFORE INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION notifications_project_scope();
REVOKE ALL ON FUNCTION notifications_project_scope() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.notifications_project_scope() OWNER TO pmis_definer;
    GRANT SELECT ON public.task_instances, public.register_records, public.sites TO pmis_definer;
  END IF;
END $$;

-- Rows written before this migration: backfill from the same two sources.
-- Guarded: sites.project_id arrives with 2640, after 12312 in lexical order;
-- 9981 re-runs this backfill once the column exists.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') THEN
    EXECUTE $q$
    UPDATE notifications n SET project_id = s.project_id
      FROM task_instances t JOIN sites s ON s.id = t.site_id
     WHERE n.project_id IS NULL AND n.task_id = t.id AND s.project_id IS NOT NULL;
    UPDATE notifications n SET project_id = s.project_id
      FROM register_records r JOIN sites s ON s.id = r.site_id
     WHERE n.project_id IS NULL AND n.task_id IS NULL AND s.project_id IS NOT NULL
       AND n.link ~ '^/registers/[^/]+/records/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       AND r.id = (regexp_match(n.link, '^/registers/[^/]+/records/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$'))[1]::uuid
       AND r.register_key = (regexp_match(n.link, '^/registers/([^/]+)/records/'))[1];
    $q$;
  END IF;
END $$;

-- Overlap refusal (Q300) learns the project dimension (12312): two rows clash only on a
-- shared region, module AND project when BOTH rows carry an enforced project scope, so
-- edit on project A and view on project B are independent rows. A row whose project scope
-- was never set (project_scope_enforced = false) has no project dimension and still
-- clashes on region and module alone, exactly as before this migration; the service
-- clash check (assignmentScopesOverlap) applies this same rule, so the API reports the
-- skip per item and the database remains the refusing backstop.
CREATE OR REPLACE FUNCTION assignment_rows_overlap(p_a uuid, p_b uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_role_assignments a JOIN public.user_role_assignments b ON b.id = p_b
    WHERE a.id = p_a AND a.id <> b.id AND a.user_id = b.user_id AND a.role_id = b.role_id
      AND (a.valid_to IS NULL OR a.valid_to > now()) AND (b.valid_to IS NULL OR b.valid_to > now())
      AND b.valid_from < coalesce(a.valid_to, 'infinity'::timestamptz) AND a.valid_from < coalesce(b.valid_to, 'infinity'::timestamptz)
      AND (a.all_regions OR b.all_regions
           OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions ra JOIN public.user_role_assignment_regions rb ON rb.region_id = ra.region_id
                      WHERE ra.assignment_id = a.id AND rb.assignment_id = b.id))
      AND (a.all_modules OR b.all_modules
           OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules ma JOIN public.user_role_assignment_modules mb
                        ON split_part(mb.module_key, '.', 1) = split_part(ma.module_key, '.', 1)
                      WHERE ma.assignment_id = a.id AND mb.assignment_id = b.id))
      AND (NOT a.project_scope_enforced OR NOT b.project_scope_enforced OR a.all_projects OR b.all_projects
           OR EXISTS (SELECT 1 FROM public.user_role_assignment_projects pa JOIN public.user_role_assignment_projects pb ON pb.project_id = pa.project_id
                      WHERE pa.assignment_id = a.id AND pb.assignment_id = b.id))
  )
$$;

CREATE CONSTRAINT TRIGGER user_role_assignment_projects_overlap AFTER INSERT OR UPDATE ON public.user_role_assignment_projects
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assignment_overlap_check();
CREATE CONSTRAINT TRIGGER user_role_assignments_overlap_projects AFTER UPDATE ON public.user_role_assignments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.all_projects IS DISTINCT FROM NEW.all_projects OR OLD.project_scope_enforced IS DISTINCT FROM NEW.project_scope_enforced)
  EXECUTE FUNCTION assignment_overlap_check();
