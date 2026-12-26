-- 999770_programs_core_security: Programs part 1, core and security.
-- Mirror: db/sql/999770_programs_core_security.sql (kept byte-identical to
-- prisma/migrations/999770_programs_core_security/migration.sql).
--
-- BINDING MODEL. Portfolio/PMO <- pmo_programmes (optional) <- Projects.
-- The display name is Programs / البرامج; the internal table stays
-- pmo_programmes (9690) and the project link stays pmo_programme_projects
-- with UNIQUE(project_id): a project sits in at most one program, and a
-- project with no link row is a standalone project directly under its
-- Portfolio. This migration creates NO `programs` table, NO parallel model
-- and NO projects.program_id column (that would be a second source of
-- truth beside the link table). Unlinking a project deletes the link row
-- only; Site Hub, custody and every register row of the project are
-- untouched.
--
-- WHAT THIS ADDS.
--   1. Program membership scope: pmo_programme_assignments
--      (programme_id, user_id, role_code) with FORCE RLS, checked inside
--      every program door. A scoped role counts only when BOTH the program
--      assignment and an active assignment of the same role code in the
--      existing roles engine (roles / user_role_assignments) exist, so the
--      program layer never becomes a second roles engine.
--   2. Positions PROGRAM_MANAGER, PROGRAM_DIRECTOR, PROGRAM_SPONSOR and
--      PROGRAM_COORDINATOR seeded in the existing roles catalogue
--      (least privilege: no all-regions, no all-modules), with narrow
--      default modules. Coordinator is follow-up/reporting read-only.
--   3. The 9690 doors (json/list/rollup/save/project add/project remove)
--      replaced with scope-aware versions: a program manager of program A
--      cannot see, join projects into, or edit program B (an invisible
--      program answers not_found, never a leak). Creation stays
--      admin.settings; a manager/director edits only their own program and
--      cannot move its portfolio, code, manager, sponsor, benefits owner
--      or budget, and a manager cannot close it.
--   4. Benefits link: pmo_programme_benefits (UNIQUE benefit_id, so one
--      benefit counts in at most one program) over the existing
--      benefits_realization register; a benefit whose portfolio_code names
--      another portfolio is refused.
--   5. Rollup without double counting, numerically reconciled: program
--      rollup counts distinct projects/sites/benefits; the portfolio
--      rollup splits projects, sites and benefits into program vs direct
--      (disjoint by construction) and reports double_count = 0 fields.
--      Program budget is reported on its own basis and is never added
--      into portfolio project money.
--   6. One scope helper for the shared platform services:
--      pmo_programme_scope_json() / pmo_programme_visible_project_ids() /
--      pmo_programme_scope_allows_project() give notifications, Report
--      Center, export, rules, automation, search, audit, documents,
--      integrations, Connect and AI/Ask the same project-id scope on the
--      existing central engines. AI/Ask stays can_execute=false with
--      mandatory HITL and external parties blocked (existing doors);
--      nothing here grants a bypass of RLS, custody (#4452), FAC closure
--      or contract_owner rules: no door in this migration writes custody,
--      acceptance or contract ownership.
--   7. Selection options for the Programs screen (items 3 and 189):
--      pmo_programme_options_json() returns, by name/code only (never a raw
--      id typed by hand), the portfolio projects that may join, the people
--      holding a program position and the unlinked benefits. Writers only.
-- Settings programmes.enabled / programmes.rollup_enabled stay OFF by
-- default (9690); this migration changes no setting. Steering scope
-- (scope_kind/scope_type 'program') is Programs part 2 (#4484, migration
-- 999760) and is deliberately not duplicated here.
-- No DROP TRIGGER, no guard or baseline weakening. Sorts after 9690/9643/
-- 9646/9975/12311/12711 and before the 9997 RLS policy sweep and the 9998
-- definer patch in lexicographic order, so both sweeps stay final.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- scope tables
CREATE TABLE IF NOT EXISTS public.pmo_programme_assignments (
  programme_id uuid NOT NULL REFERENCES public.pmo_programmes (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role_code    text NOT NULL CHECK (role_code IN
                 ('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR', 'PROGRAM_COORDINATOR')),
  valid_from   timestamptz NOT NULL DEFAULT now(),
  valid_to     timestamptz CHECK (valid_to IS NULL OR valid_to > valid_from),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (programme_id, user_id, role_code)
);
CREATE INDEX IF NOT EXISTS pmo_programme_assignments_user
  ON public.pmo_programme_assignments (user_id);
CREATE INDEX IF NOT EXISTS pmo_programme_assignments_programme
  ON public.pmo_programme_assignments (programme_id);

CREATE TABLE IF NOT EXISTS public.pmo_programme_benefits (
  programme_id uuid NOT NULL REFERENCES public.pmo_programmes (id) ON DELETE CASCADE,
  benefit_id   uuid NOT NULL UNIQUE,
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (programme_id, benefit_id)
);
CREATE INDEX IF NOT EXISTS pmo_programme_benefits_programme
  ON public.pmo_programme_benefits (programme_id);

-- ------------------------------------------------- positions in the roles engine
DROP TABLE IF EXISTS pg_temp._prog_new_role;
CREATE TEMP TABLE _prog_new_role AS
  WITH i AS (
    INSERT INTO public.roles (code, name_en, name_ar, description_en, description_ar, team,
                              default_profile_id, default_all_regions, default_all_modules,
                              can_hold_matrix_levels, sort, dashboard_tabs, capabilities, hide_messages_inbox)
    SELECT v.code, v.name_en, v.name_ar, v.desc_en, v.desc_ar, 'none'::"TeamKind",
           (SELECT id FROM public.permission_profiles WHERE code = v.profile),
           false, false, v.can_hold, v.sort, v.tabs, ARRAY[]::text[], false
    FROM (VALUES
      ('PROGRAM_MANAGER', 'Program Manager', 'مدير البرنامج',
       'Runs one program (Programs) inside its portfolio: edits the program, joins and unlinks its projects and links its benefits, only inside the program named on the assignment. Never sees or edits another program; no custody, FAC or contract-owner bypass.',
       'يدير برنامجًا واحدًا (البرامج) داخل محفظته: يحرر البرنامج ويضم مشاريعه ويفكها ويربط منافعه داخل البرنامج المسمى في التكليف فقط، دون رؤية أو تحرير برنامج آخر ودون تجاوز الاحتجاز أو القبول النهائي أو مالك العقد.',
       'project_manager', 800, ARRAY['pmo','cw','te'], true),
      ('PROGRAM_DIRECTOR', 'Program Director', 'مدير عام البرنامج',
       'Directs one program at governance level: approves program changes, assigns program roles and may close the program, only inside the program named on the assignment and inside the authority-matrix ceiling.',
       'يدير برنامجًا واحدًا على مستوى الحوكمة: يعتمد تغييرات البرنامج ويسند أدواره ويغلقه داخل البرنامج المسمى في التكليف وضمن سقف مصفوفة الصلاحيات فقط.',
       'governance_approver', 810, ARRAY['pmo','cw','te'], true),
      ('PROGRAM_SPONSOR', 'Program Sponsor', 'راعي البرنامج',
       'Sponsors one program: owns its business case and benefits at governance level, only inside the program named on the assignment; never enters the work it sponsors.',
       'يرعى برنامجًا واحدًا: يملك دراسة جدواه ومنافعه على مستوى الحوكمة داخل البرنامج المسمى في التكليف فقط دون إدخال العمل الذي يرعاه.',
       'governance_approver', 820, ARRAY['pmo','cw','te'], true),
      ('PROGRAM_COORDINATOR', 'Program Coordinator', 'منسق البرنامج',
       'Follow-up and reporting for one program, read-only: sees the program named on the assignment, never edits it, joins no project and assigns no role.',
       'متابعة وتقارير لبرنامج واحد للقراءة فقط: يرى البرنامج المسمى في التكليف دون تحريره أو ضم مشروع أو إسناد دور.',
       'reviewer', 830, ARRAY['pmo','cw','te'], false)
    ) AS v(code, name_en, name_ar, desc_en, desc_ar, profile, sort, tabs, can_hold)
    WHERE EXISTS (SELECT 1 FROM public.permission_profiles WHERE code = v.profile)
    ON CONFLICT (code) DO NOTHING RETURNING id, code)
  SELECT id, code FROM i;

INSERT INTO public.role_default_modules (role_id, module_key)
SELECT r.id, v.module_key
FROM pg_temp._prog_new_role r
JOIN (VALUES
  ('PROGRAM_MANAGER', 'dashboard'), ('PROGRAM_MANAGER', 'reports'),
  ('PROGRAM_MANAGER', 'risks'), ('PROGRAM_MANAGER', 'issues'),
  ('PROGRAM_DIRECTOR', 'dashboard'), ('PROGRAM_DIRECTOR', 'reports'),
  ('PROGRAM_DIRECTOR', 'approvals'),
  ('PROGRAM_SPONSOR', 'dashboard'), ('PROGRAM_SPONSOR', 'reports'),
  ('PROGRAM_COORDINATOR', 'dashboard'), ('PROGRAM_COORDINATOR', 'reports')
) AS v(code, module_key) ON v.code = r.code
ON CONFLICT DO NOTHING;
DROP TABLE pg_temp._prog_new_role;

-- Backfill the scope from the legacy manager/sponsor fields, only where the
-- person already holds the matching position in the roles engine (the scope
-- check below requires both, so a backfilled row alone grants nothing).
INSERT INTO public.pmo_programme_assignments (programme_id, user_id, role_code)
SELECT p.id, p.manager_id, 'PROGRAM_MANAGER' FROM public.pmo_programmes p
WHERE p.manager_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.user_role_assignments a
              JOIN public.roles r ON r.id = a.role_id
              WHERE a.user_id = p.manager_id AND r.code = 'PROGRAM_MANAGER'
                AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to >= now()))
ON CONFLICT DO NOTHING;
INSERT INTO public.pmo_programme_assignments (programme_id, user_id, role_code)
SELECT p.id, p.sponsor_id, 'PROGRAM_SPONSOR' FROM public.pmo_programmes p
WHERE p.sponsor_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.user_role_assignments a
              JOIN public.roles r ON r.id = a.role_id
              WHERE a.user_id = p.sponsor_id AND r.code = 'PROGRAM_SPONSOR'
                AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to >= now()))
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- scope helpers
-- The caller's program role, or NULL. Both halves are required: the program
-- assignment row AND an active engine assignment of the same role code.
CREATE OR REPLACE FUNCTION public.pmo_programme_role_of(p_user uuid, p_programme uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT pa.role_code
    FROM public.pmo_programme_assignments pa
    JOIN public.user_role_assignments a ON a.user_id = pa.user_id
    JOIN public.roles r ON r.id = a.role_id AND r.code = pa.role_code
   WHERE pa.programme_id = p_programme AND pa.user_id = p_user
     AND pa.valid_from <= now() AND (pa.valid_to IS NULL OR pa.valid_to >= now())
     AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to >= now())
   ORDER BY CASE pa.role_code
              WHEN 'PROGRAM_DIRECTOR' THEN 0 WHEN 'PROGRAM_SPONSOR' THEN 1
              WHEN 'PROGRAM_MANAGER' THEN 2 ELSE 3 END
   LIMIT 1 $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_can_view(p_user uuid, p_programme uuid)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pf uuid;
BEGIN
  SELECT portfolio_id INTO pf FROM public.pmo_programmes WHERE id = p_programme;
  IF pf IS NULL THEN RETURN false; END IF;
  IF public.app_user_is_system_admin(p_user) THEN RETURN true; END IF;
  IF public.pmo_programme_role_of(p_user, p_programme) IS NOT NULL THEN RETURN true; END IF;
  RETURN public.pmo_features_can_view_portfolio(p_user, pf);
END $$;

-- Write gate inside the doors. p_min: 'manager' (manager/director/sponsor)
-- or 'director' (director/sponsor). admin.settings for all regions always
-- passes. An invisible program answers not_found; a visible read-only
-- caller (coordinator, portfolio member) answers action_forbidden.
CREATE OR REPLACE FUNCTION public.pmo_programme_require_write(p_programme uuid, p_min text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pmo_programmes WHERE id = p_programme) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF public.pmo_actor_is_portfolio_admin() THEN RETURN 'ADMIN'; END IF;
  role := public.pmo_programme_role_of(actor, p_programme);
  IF role IS NULL THEN
    IF public.pmo_programme_can_view(actor, p_programme) THEN
      PERFORM public.wf_err('action_forbidden',
        jsonb_build_object('detail', 'Only the program manager or director of this program may write it.'));
    END IF;
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_min = 'director' AND role NOT IN ('PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Only the program director or sponsor of this program may do this.'));
  END IF;
  IF role = 'PROGRAM_COORDINATOR' THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'The program coordinator is follow-up and reporting only.'));
  END IF;
  RETURN role;
END $$;

-- One scope for the shared platform services: the distinct project ids of
-- every program the caller holds a scoped role in. Central engines filter
-- by these ids; no parallel copy of any service is created.
CREATE OR REPLACE FUNCTION public.pmo_programme_visible_project_ids(p_user uuid)
RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT pp.project_id), '{}'::uuid[])
    FROM public.pmo_programme_projects pp
   WHERE public.pmo_programme_role_of(p_user, pp.programme_id) IS NOT NULL $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_scope_allows_project(p_user uuid, p_project uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_user_is_system_admin(p_user)
      OR p_project = ANY (public.pmo_programme_visible_project_ids(p_user))
      OR public.pmo_features_can_view_project(p_user, p_project) $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_scope_json(p_programme uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pf uuid; role text; ids uuid[];
BEGIN
  SELECT portfolio_id INTO pf FROM public.pmo_programmes WHERE id = p_programme;
  IF pf IS NULL OR NOT public.pmo_programme_can_view(p_user, p_programme) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  role := public.pmo_programme_role_of(p_user, p_programme);
  SELECT coalesce(array_agg(DISTINCT project_id), '{}'::uuid[]) INTO ids
    FROM public.pmo_programme_projects WHERE programme_id = p_programme;
  RETURN jsonb_build_object(
    'scope_kind', 'programme', 'programme_id', p_programme, 'portfolio_id', pf,
    'display_name_en', 'Programs', 'display_name_ar', 'البرامج',
    'role', role, 'project_ids', to_jsonb(ids), 'project_count', coalesce(array_length(ids, 1), 0),
    'services', jsonb_build_array(
      jsonb_build_object('service', 'notifications', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'report_center', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'export', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'rules', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'automation', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'search', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'audit', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'documents', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'integrations', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'connect', 'engine', 'existing', 'scope_filter', 'project_ids'),
      jsonb_build_object('service', 'ai_ask', 'engine', 'existing', 'scope_filter', 'project_ids',
                         'can_execute', false, 'hitl_mandatory', true, 'external_blocked', true)),
    'grants_no_bypass', jsonb_build_array('rls', 'custody', 'fac_closure', 'contract_owner'));
END $$;

-- Foreign keys re-asserted: 9690 adds the portfolio/project keys only when
-- the J-1 tables already exist at its apply time; if that order ever flips,
-- the keys would be missing forever. Idempotent: existing keys are kept.
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
        WHERE conname = 'pmo_programme_projects_project_fk'
          AND conrelid = 'public.pmo_programme_projects'::regclass) THEN
    ALTER TABLE public.pmo_programme_projects
      ADD CONSTRAINT pmo_programme_projects_project_fk
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
        WHERE conname = 'pmo_programmes_portfolio_fk'
          AND conrelid = 'public.pmo_programmes'::regclass) THEN
    ALTER TABLE public.pmo_programmes
      ADD CONSTRAINT pmo_programmes_portfolio_fk
      FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS pmo_programme_assignments_created_by
  ON public.pmo_programme_assignments (created_by);
CREATE INDEX IF NOT EXISTS pmo_programme_benefits_created_by
  ON public.pmo_programme_benefits (created_by);

-- Scope wiring on the existing engine: the one PMO project-visibility helper
-- (9643) now unions portfolio membership with the caller's program scope, so
-- every existing consumer (metrics, PLC rollup, board pack, PMO features)
-- sees exactly the projects of the programs the caller holds a scoped role
-- in -- never another program's projects, and no custody/FAC/contract-owner
-- bypass (visibility only; writes stay with their own doors).
CREATE OR REPLACE FUNCTION public.pmo_member_project_ids(p_user uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN public.app_user_is_system_admin(p_user)
    THEN (SELECT coalesce(array_agg(id), '{}'::uuid[]) FROM public.projects)
    ELSE (SELECT coalesce(array_agg(DISTINCT pid), '{}'::uuid[])
          FROM (SELECT pp.project_id AS pid
                  FROM public.pmo_portfolio_projects pp
                  JOIN public.pmo_portfolio_members m
                    ON m.portfolio_id = pp.portfolio_id AND m.user_id = p_user
                UNION
                SELECT unnest(public.pmo_programme_visible_project_ids(p_user))) s)
  END $$;

-- ---------------------------------------------------------------- readers (9690, scope-aware)
CREATE OR REPLACE FUNCTION public.pmo_programme_json(p_programme uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; projs jsonb;
BEGIN
  IF NOT public.pmo_programme_can_view(p_user, p_programme) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'id', p.id, 'portfolio_id', p.portfolio_id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
      'manager_id', p.manager_id, 'sponsor_id', p.sponsor_id, 'benefits_owner_id', p.benefits_owner_id,
      'description_en', p.description_en, 'description_ar', p.description_ar,
      'planned_start', p.planned_start, 'planned_end', p.planned_end,
      'budget_amount', p.budget_amount, 'budget_currency', p.budget_currency,
      'status', p.status, 'lifecycle_stage', p.lifecycle_stage,
      'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'display_name_en', 'Programs', 'display_name_ar', 'البرامج',
      'my_role', public.pmo_programme_role_of(p_user, p.id),
      'portfolio_basis', CASE WHEN to_regclass('public.pmo_portfolios') IS NULL THEN 'unresolved_until_j1' ELSE 'resolved' END)
    INTO r FROM public.pmo_programmes p WHERE p.id = p_programme;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF to_regclass('public.projects') IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', pp.project_id, 'code', NULL, 'name_en', NULL, 'status', NULL) ORDER BY pp.created_at), '[]'::jsonb)
      INTO projs FROM public.pmo_programme_projects pp WHERE pp.programme_id = p_programme;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', pp.project_id, 'code', pr.code, 'name_en', pr.name_en, 'status', pr.status) ORDER BY pp.created_at), '[]'::jsonb)
      INTO projs FROM public.pmo_programme_projects pp LEFT JOIN public.projects pr ON pr.id = pp.project_id WHERE pp.programme_id = p_programme;
  END IF;
  RETURN r || jsonb_build_object('projects', projs, 'project_count', jsonb_array_length(projs));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programmes_json(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'portfolio_id', p.portfolio_id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
      'manager_id', p.manager_id, 'sponsor_id', p.sponsor_id, 'benefits_owner_id', p.benefits_owner_id,
      'planned_start', p.planned_start, 'planned_end', p.planned_end,
      'budget_amount', p.budget_amount, 'budget_currency', p.budget_currency,
      'status', p.status, 'lifecycle_stage', p.lifecycle_stage,
      'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'my_role', public.pmo_programme_role_of(p_user, p.id),
      'project_count', (SELECT count(DISTINCT pp.project_id)::int FROM public.pmo_programme_projects pp WHERE pp.programme_id = p.id))
    ORDER BY p.code), '[]'::jsonb)
    INTO rows FROM public.pmo_programmes p
    WHERE public.pmo_programme_can_view(p_user, p.id);
  RETURN jsonb_build_object('programmes', rows, 'total', jsonb_array_length(rows));
END $$;

-- Program rollup: distinct projects, distinct sites, progress on the site
-- basis, benefits from the linked register records (each benefit in at most
-- one program, UNIQUE benefit_id). Money bases stay separate: the program
-- budget is never added to benefit money or portfolio project money.
CREATE OR REPLACE FUNCTION public.pmo_programme_rollup(p_programme uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; sites int; sites_done int; by_status jsonb; ben jsonb; proj_n int;
BEGIN
  IF NOT public.pmo_programme_can_view(p_user, p_programme) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object('id', p.id, 'portfolio_id', p.portfolio_id, 'code', p.code,
           'name_en', p.name_en, 'name_ar', p.name_ar, 'status', p.status,
           'budget_amount', p.budget_amount, 'budget_currency', p.budget_currency,
           'budget_basis', 'programme_own_not_added_to_portfolio')
    INTO r FROM public.pmo_programmes p WHERE p.id = p_programme;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT count(DISTINCT project_id)::int INTO proj_n
    FROM public.pmo_programme_projects WHERE programme_id = p_programme;
  IF to_regclass('public.projects') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') THEN
    sites := NULL; sites_done := NULL; by_status := '[]'::jsonb;
  ELSE
    SELECT count(DISTINCT s.id)::int,
           count(DISTINCT s.id) FILTER (WHERE s.overall_status = 'completed')::int
      INTO sites, sites_done
      FROM public.sites s JOIN public.pmo_programme_projects pp ON pp.project_id = s.project_id
     WHERE pp.programme_id = p_programme;
    SELECT coalesce(jsonb_agg(jsonb_build_object('status', x.status, 'projects', x.n) ORDER BY x.status), '[]'::jsonb) INTO by_status
      FROM (SELECT pr.status, count(DISTINCT pr.id)::int AS n FROM public.pmo_programme_projects pp
              JOIN public.projects pr ON pr.id = pp.project_id WHERE pp.programme_id = p_programme
             GROUP BY pr.status) x;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'benefits_realization') THEN
    ben := jsonb_build_object('basis', 'unavailable_until_brm_3864', 'realized_total', NULL,
                              'target_total', NULL, 'benefit_count', 0);
  ELSE
    SELECT jsonb_build_object('basis', 'benefits_realization_register',
             'realized_total', coalesce(sum(CASE WHEN (rec.data ->> 'realized_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                                                 THEN (rec.data ->> 'realized_value')::numeric ELSE 0 END), 0),
             'target_total', coalesce(sum(CASE WHEN (rec.data ->> 'target_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                                               THEN (rec.data ->> 'target_value')::numeric ELSE 0 END), 0),
             'benefit_count', count(DISTINCT rec.entity_id)::int)
      INTO ben
      FROM public.pmo_programme_benefits pb
      JOIN public.register_records rec
        ON rec.register_key = 'benefits_realization' AND rec.is_current AND rec.state <> 'voided'
       AND rec.entity_id = pb.benefit_id
     WHERE pb.programme_id = p_programme;
  END IF;
  RETURN r || jsonb_build_object(
    'project_count', proj_n,
    'site_count', sites, 'sites_completed', sites_done,
    'site_basis', CASE WHEN sites IS NULL THEN 'unavailable_until_j1' ELSE 'sites' END,
    'progress_pct', CASE WHEN sites IS NULL OR sites = 0 THEN NULL
                         ELSE round(100.0 * sites_done / sites, 2) END,
    'progress_basis', 'sites_completed_over_distinct_sites',
    'by_status', by_status,
    'benefits', ben,
    'double_count', jsonb_build_object('projects', 0, 'sites', 0, 'benefits', 0, 'money', 0));
END $$;

-- Portfolio rollup over the optional program layer, numerically reconciled:
-- every portfolio project/site/benefit is counted exactly once, split into
-- program vs direct (disjoint by construction). Portfolio-wide figures are
-- for a System Admin or a portfolio member only; a program manager reads
-- their own program rollup, never the whole portfolio through this door.
CREATE OR REPLACE FUNCTION public.pmo_portfolio_programmes_rollup(p_portfolio uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pf_code text; progs jsonb;
  proj_total int; proj_prog int; proj_direct int;
  site_total int; site_prog int; site_direct int;
  ben_total numeric; ben_prog numeric; ben_direct numeric; ben_n int; ben_prog_n int; ben_direct_n int;
BEGIN
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    SELECT code INTO pf_code FROM public.pmo_portfolios WHERE id = p_portfolio;
  END IF;
  IF pf_code IS NULL AND NOT EXISTS (SELECT 1 FROM public.pmo_programmes WHERE portfolio_id = p_portfolio) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF NOT public.pmo_features_can_view_portfolio(p_user, p_portfolio) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  SELECT count(DISTINCT pf.project_id)::int,
         count(DISTINCT pf.project_id) FILTER (WHERE EXISTS
           (SELECT 1 FROM public.pmo_programme_projects pp
              JOIN public.pmo_programmes pr ON pr.id = pp.programme_id
             WHERE pp.project_id = pf.project_id AND pr.portfolio_id = p_portfolio))::int
    INTO proj_total, proj_prog
    FROM public.pmo_portfolio_projects pf WHERE pf.portfolio_id = p_portfolio;
  proj_direct := proj_total - proj_prog;
  SELECT count(DISTINCT s.id)::int,
         count(DISTINCT s.id) FILTER (WHERE EXISTS
           (SELECT 1 FROM public.pmo_programme_projects pp
              JOIN public.pmo_programmes pr ON pr.id = pp.programme_id
             WHERE pp.project_id = s.project_id AND pr.portfolio_id = p_portfolio))::int
    INTO site_total, site_prog
    FROM public.sites s
    JOIN public.pmo_portfolio_projects pf ON pf.project_id = s.project_id
   WHERE pf.portfolio_id = p_portfolio;
  site_direct := site_total - site_prog;
  -- Benefits: program-linked (this portfolio's programs) vs direct
  -- (portfolio_code match and not program-linked anywhere). Disjoint sets.
  SELECT coalesce(sum(v.realized), 0), count(*)::int,
         coalesce(sum(v.realized) FILTER (WHERE v.in_program), 0),
         count(*) FILTER (WHERE v.in_program)::int,
         coalesce(sum(v.realized) FILTER (WHERE NOT v.in_program), 0),
         count(*) FILTER (WHERE NOT v.in_program)::int
    INTO ben_total, ben_n, ben_prog, ben_prog_n, ben_direct, ben_direct_n
    FROM (SELECT rec.entity_id,
                 CASE WHEN (rec.data ->> 'realized_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                      THEN (rec.data ->> 'realized_value')::numeric ELSE 0 END AS realized,
                 EXISTS (SELECT 1 FROM public.pmo_programme_benefits pb
                           JOIN public.pmo_programmes pr ON pr.id = pb.programme_id
                          WHERE pb.benefit_id = rec.entity_id
                            AND pr.portfolio_id = p_portfolio) AS in_program
            FROM public.register_records rec
           WHERE rec.register_key = 'benefits_realization' AND rec.is_current AND rec.state <> 'voided'
             AND (EXISTS (SELECT 1 FROM public.pmo_programme_benefits pb
                            JOIN public.pmo_programmes pr ON pr.id = pb.programme_id
                           WHERE pb.benefit_id = rec.entity_id AND pr.portfolio_id = p_portfolio)
                  OR (pf_code IS NOT NULL AND rec.data ->> 'portfolio_code' = pf_code
                      AND NOT EXISTS (SELECT 1 FROM public.pmo_programme_benefits pb2
                                       WHERE pb2.benefit_id = rec.entity_id)))) v;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', pr.id, 'code', pr.code, 'name_en', pr.name_en, 'name_ar', pr.name_ar,
           'status', pr.status,
           'project_count', (SELECT count(DISTINCT pp.project_id)::int
                               FROM public.pmo_programme_projects pp WHERE pp.programme_id = pr.id))
         ORDER BY pr.code), '[]'::jsonb)
    INTO progs FROM public.pmo_programmes pr WHERE pr.portfolio_id = p_portfolio;
  RETURN jsonb_build_object(
    'portfolio_id', p_portfolio, 'portfolio_code', pf_code,
    'programmes', progs,
    'projects', jsonb_build_object('total', proj_total, 'in_programmes', proj_prog,
                                   'direct', proj_direct,
                                   'reconciled', proj_prog + proj_direct = proj_total),
    'sites', jsonb_build_object('total', site_total, 'in_programmes', site_prog,
                                'direct', site_direct,
                                'reconciled', site_prog + site_direct = site_total),
    'benefits', jsonb_build_object('realized_total', ben_total, 'benefit_count', ben_n,
                                   'in_programmes_realized', ben_prog, 'in_programmes_count', ben_prog_n,
                                   'direct_realized', ben_direct, 'direct_count', ben_direct_n,
                                   'reconciled', ben_prog + ben_direct = ben_total
                                                 AND ben_prog_n + ben_direct_n = ben_n),
    'double_count', jsonb_build_object(
      'projects', proj_prog + proj_direct - proj_total,
      'sites', site_prog + site_direct - site_total,
      'benefits', ben_prog_n + ben_direct_n - ben_n,
      'money', ben_prog + ben_direct - ben_total));
END $$;

-- ---------------------------------------------------------------- writers (9690, scope-aware)
CREATE OR REPLACE FUNCTION public.pmo_programme_save(p_id uuid, p_portfolio_id uuid, p_code text, p_name_en text, p_name_ar text, p_manager_id uuid, p_status text, p_lifecycle_stage text, p_reason text, p_version integer,
  p_sponsor_id uuid DEFAULT NULL, p_benefits_owner_id uuid DEFAULT NULL,
  p_description_en text DEFAULT NULL, p_description_ar text DEFAULT NULL,
  p_planned_start date DEFAULT NULL, p_planned_end date DEFAULT NULL,
  p_budget_amount numeric DEFAULT NULL, p_budget_currency text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_programmes%ROWTYPE; before jsonb; after jsonb; nid uuid; role text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF p_id IS NULL THEN
    -- Creation has no program scope yet: admin.settings only, as before.
    PERFORM public.calc_require_admin('admin.settings', true);
    role := 'ADMIN';
  ELSE
    role := public.pmo_programme_require_write(p_id, 'manager');
  END IF;
  IF p_code IS NULL OR char_length(btrim(p_code)) NOT BETWEEN 1 AND 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/code', 'invalid', '1 to 40 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'active', 'on_hold', 'completed', 'closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft, active, on_hold, completed or closed.'))));
  END IF;
  IF p_lifecycle_stage IS NULL OR p_lifecycle_stage NOT IN ('initiating', 'planning', 'executing', 'closing', 'closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lifecycle_stage', 'invalid', 'initiating, planning, executing, closing or closed.'))));
  END IF;
  IF p_manager_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_manager_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/manager_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_sponsor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_sponsor_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/sponsor_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_benefits_owner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_benefits_owner_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/benefits_owner_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_planned_start IS NOT NULL AND p_planned_end IS NOT NULL AND p_planned_end < p_planned_start THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/planned_end', 'invalid', 'Planned end is before planned start.'))));
  END IF;
  IF p_budget_amount IS NOT NULL AND p_budget_amount < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/budget_amount', 'invalid', 'Not negative.'))));
  END IF;
  IF p_budget_currency IS NOT NULL AND upper(p_budget_currency) !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/budget_currency', 'invalid', 'A 3-letter currency code.'))));
  END IF;
  IF p_status = 'active' AND coalesce((public.pmo_feature_setting('programmes.require_sponsor_on_active'))::boolean, false)
     AND p_sponsor_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/sponsor_id', 'required', 'An active programme needs a sponsor (settings).'))));
  END IF;
  IF (p_status = 'closed' OR p_lifecycle_stage = 'closed')
     AND coalesce((public.pmo_feature_setting('programmes.require_benefits_owner_on_close'))::boolean, false)
     AND p_benefits_owner_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/benefits_owner_id', 'required', 'Closing needs a benefits owner (settings).'))));
  END IF;
  IF p_id IS NOT NULL AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.pmo_programme_projects pp
       JOIN public.pmo_portfolio_projects pf ON pf.project_id = pp.project_id
       WHERE pp.programme_id = p_id AND pf.portfolio_id IS DISTINCT FROM p_portfolio_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Programme projects belong to another portfolio; move the projects first.'));
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = p_portfolio_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/portfolio_id', 'unknown', 'No such portfolio.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_programmes p WHERE p.code = btrim(p_code) AND p.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A programme with this code exists.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_programmes (portfolio_id, code, name_en, name_ar, manager_id, sponsor_id, benefits_owner_id,
      description_en, description_ar, planned_start, planned_end, budget_amount, budget_currency, status, lifecycle_stage, created_by)
    VALUES (p_portfolio_id, btrim(p_code), btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), p_manager_id,
      p_sponsor_id, p_benefits_owner_id, NULLIF(btrim(coalesce(p_description_en, '')), ''), NULLIF(btrim(coalesce(p_description_ar, '')), ''),
      p_planned_start, p_planned_end, p_budget_amount, upper(p_budget_currency), p_status, p_lifecycle_stage, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_programmes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    -- A scoped manager/director edits their own program only, and never its
    -- portfolio, code, people or budget; a manager never closes it.
    IF role <> 'ADMIN' THEN
      IF p_portfolio_id IS DISTINCT FROM t.portfolio_id OR btrim(p_code) IS DISTINCT FROM t.code
         OR p_manager_id IS DISTINCT FROM t.manager_id OR p_sponsor_id IS DISTINCT FROM t.sponsor_id
         OR p_benefits_owner_id IS DISTINCT FROM t.benefits_owner_id
         OR p_budget_amount IS DISTINCT FROM t.budget_amount
         OR upper(p_budget_currency) IS DISTINCT FROM t.budget_currency THEN
        PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
          'A program manager or director cannot change the portfolio, code, manager, sponsor, benefits owner or budget of the program.'));
      END IF;
      IF role = 'PROGRAM_MANAGER' AND (p_status IN ('completed', 'closed') OR p_lifecycle_stage = 'closed') THEN
        PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
          'Closing a program needs its director or sponsor.'));
      END IF;
    END IF;
    before := public.pmo_programme_json(p_id, public.app_actor());
    UPDATE public.pmo_programmes SET portfolio_id = p_portfolio_id, code = btrim(p_code), name_en = btrim(p_name_en),
      name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''), manager_id = p_manager_id,
      sponsor_id = p_sponsor_id, benefits_owner_id = p_benefits_owner_id,
      description_en = NULLIF(btrim(coalesce(p_description_en, '')), ''), description_ar = NULLIF(btrim(coalesce(p_description_ar, '')), ''),
      planned_start = p_planned_start, planned_end = p_planned_end,
      budget_amount = p_budget_amount, budget_currency = upper(p_budget_currency), status = p_status,
      lifecycle_stage = p_lifecycle_stage, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := public.pmo_programme_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_programme_create' ELSE 'pmo_programme_update' END, 'programme', nid::text, before, after, btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'pmo', 'programme_changed',
        jsonb_build_object('occurrence_key', 'programme:' || nid::text || ':v' || (after ->> 'row_version'),
          'programme_id', nid::text, 'portfolio_id', p_portfolio_id::text, 'status', p_status, 'label', btrim(p_code)),
        'programme:' || nid::text || ':v' || (after ->> 'row_version');
  END IF;
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_project_add(p_programme uuid, p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE role text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  role := public.pmo_programme_require_write(p_programme, 'manager');
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = p_project) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/project_id', 'unknown', 'No such project.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_programme_projects pp WHERE pp.project_id = p_project AND pp.programme_id IS DISTINCT FROM p_programme) THEN
    -- A scoped caller must not learn that the project sits in another
    -- program: the same not_found as an invisible program.
    IF role = 'ADMIN' THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'The project is already in another programme.'));
    ELSE
      PERFORM public.wf_err('not_found');
    END IF;
  END IF;
  IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.pmo_portfolio_projects pf
       JOIN public.pmo_programmes pr ON pr.id = p_programme
       WHERE pf.project_id = p_project AND pf.portfolio_id IS DISTINCT FROM pr.portfolio_id) THEN
    IF role = 'ADMIN' THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'The project belongs to another portfolio than the programme.'));
    ELSE
      PERFORM public.wf_err('not_found');
    END IF;
  END IF;
  INSERT INTO public.pmo_programme_projects (programme_id, project_id, created_by) VALUES (p_programme, p_project, public.app_actor())
  ON CONFLICT (programme_id, project_id) DO NOTHING;
  PERFORM public.log_audit_write('pmo_programme_project_add', 'programme', p_programme::text, NULL,
    jsonb_build_object('programme_id', p_programme, 'project_id', p_project), btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'pmo', 'programme_changed',
        jsonb_build_object('occurrence_key', 'programme-project:' || p_programme::text || ':' || p_project::text,
          'programme_id', p_programme::text, 'project_id', p_project::text),
        'programme-project:' || p_programme::text || ':' || p_project::text;
  END IF;
  RETURN public.pmo_programme_json(p_programme, public.app_actor());
END $$;

-- Unlink deletes the link row only: the project, its Site Hub, custody and
-- registers are untouched, and the project stands alone under its Portfolio.
CREATE OR REPLACE FUNCTION public.pmo_programme_project_remove(p_programme uuid, p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.pmo_programme_require_write(p_programme, 'manager');
  IF NOT EXISTS (SELECT 1 FROM public.pmo_programme_projects pp WHERE pp.programme_id = p_programme AND pp.project_id = p_project) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  DELETE FROM public.pmo_programme_projects WHERE programme_id = p_programme AND project_id = p_project;
  PERFORM public.log_audit_write('pmo_programme_project_remove', 'programme', p_programme::text, NULL,
    jsonb_build_object('programme_id', p_programme, 'project_id', p_project, 'data_preserved', true), btrim(p_reason));
  RETURN public.pmo_programme_json(p_programme, public.app_actor())
      || jsonb_build_object('unlinked_project_id', p_project, 'data_preserved', true);
END $$;

-- ---------------------------------------------------------------- assignments
CREATE OR REPLACE FUNCTION public.pmo_programme_assignments_json(p_programme uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.pmo_programme_can_view(p_user, p_programme) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'programme_id', pa.programme_id, 'user_id', pa.user_id, 'role_code', pa.role_code,
           'valid_from', pa.valid_from, 'valid_to', pa.valid_to,
           'engine_assignment_active', EXISTS (
             SELECT 1 FROM public.user_role_assignments a
             JOIN public.roles r ON r.id = a.role_id AND r.code = pa.role_code
             WHERE a.user_id = pa.user_id AND a.valid_from <= now()
               AND (a.valid_to IS NULL OR a.valid_to >= now())))
         ORDER BY pa.role_code, pa.user_id), '[]'::jsonb)
    INTO rows FROM public.pmo_programme_assignments pa WHERE pa.programme_id = p_programme;
  RETURN jsonb_build_object('programme_id', p_programme, 'assignments', rows,
                            'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_assignment_save(
  p_programme uuid, p_user uuid, p_role_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.pmo_programme_require_write(p_programme, 'director');
  IF p_role_code NOT IN ('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR', 'PROGRAM_COORDINATOR') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/role_code', 'invalid',
        'PROGRAM_MANAGER, PROGRAM_DIRECTOR, PROGRAM_SPONSOR or PROGRAM_COORDINATOR.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/user_id', 'unknown', 'No such user.'))));
  END IF;
  -- The roles engine stays the one engine: the person must already hold the
  -- position there; this door only scopes it to this program.
  IF NOT EXISTS (SELECT 1 FROM public.user_role_assignments a
                 JOIN public.roles r ON r.id = a.role_id AND r.code = p_role_code
                 WHERE a.user_id = p_user AND a.valid_from <= now()
                   AND (a.valid_to IS NULL OR a.valid_to >= now())) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/user_id', 'position_not_assigned',
        'Assign the position in Settings (roles engine) first, then scope it to this program.'))));
  END IF;
  INSERT INTO public.pmo_programme_assignments (programme_id, user_id, role_code, created_by)
  VALUES (p_programme, p_user, p_role_code, public.app_actor())
  ON CONFLICT (programme_id, user_id, role_code) DO UPDATE SET valid_to = NULL;
  PERFORM public.log_audit_write('pmo_programme_assignment_save', 'programme', p_programme::text, NULL,
    jsonb_build_object('programme_id', p_programme, 'user_id', p_user, 'role_code', p_role_code),
    btrim(p_reason));
  RETURN public.pmo_programme_assignments_json(p_programme, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_assignment_remove(
  p_programme uuid, p_user uuid, p_role_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE role text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  role := public.pmo_programme_require_write(p_programme, 'director');
  IF role <> 'ADMIN' AND p_user = public.app_actor()
     AND p_role_code IN ('PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR')
     AND NOT EXISTS (SELECT 1 FROM public.pmo_programme_assignments pa
                      WHERE pa.programme_id = p_programme
                        AND pa.role_code IN ('PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR')
                        AND pa.user_id IS DISTINCT FROM p_user) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'The last program director or sponsor cannot remove themselves; an admin can.'));
  END IF;
  DELETE FROM public.pmo_programme_assignments
   WHERE programme_id = p_programme AND user_id = p_user AND role_code = p_role_code;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('pmo_programme_assignment_remove', 'programme', p_programme::text, NULL,
    jsonb_build_object('programme_id', p_programme, 'user_id', p_user, 'role_code', p_role_code),
    btrim(p_reason));
  RETURN public.pmo_programme_assignments_json(p_programme, public.app_actor());
END $$;

-- ---------------------------------------------------------------- benefits link
CREATE OR REPLACE FUNCTION public.pmo_programme_benefits_json(p_programme uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.pmo_programme_can_view(p_user, p_programme) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'programme_id', pb.programme_id, 'benefit_id', pb.benefit_id,
           'realized_value', CASE WHEN (rec.data ->> 'realized_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                                  THEN (rec.data ->> 'realized_value')::numeric END,
           'target_value', CASE WHEN (rec.data ->> 'target_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                                THEN (rec.data ->> 'target_value')::numeric END,
           'portfolio_code', rec.data ->> 'portfolio_code')
         ORDER BY pb.created_at), '[]'::jsonb)
    INTO rows
    FROM public.pmo_programme_benefits pb
    LEFT JOIN public.register_records rec
      ON rec.register_key = 'benefits_realization' AND rec.is_current AND rec.state <> 'voided'
     AND rec.entity_id = pb.benefit_id
   WHERE pb.programme_id = p_programme;
  RETURN jsonb_build_object('programme_id', p_programme, 'benefits', rows,
                            'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_benefit_attach(
  p_programme uuid, p_benefit uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE role text; pf_code text; ben_pf text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  role := public.pmo_programme_require_write(p_programme, 'manager');
  IF to_regprocedure('public.pmo_benefit_exists(uuid)') IS NULL
     OR NOT public.pmo_benefit_exists(p_benefit) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/benefit_id', 'unknown',
        'No such benefit in the benefits_realization register.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_programme_benefits pb
              WHERE pb.benefit_id = p_benefit AND pb.programme_id IS DISTINCT FROM p_programme) THEN
    IF role = 'ADMIN' THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail',
        'The benefit is already linked to another programme; it counts once.'));
    ELSE
      PERFORM public.wf_err('not_found');
    END IF;
  END IF;
  SELECT pf.code INTO pf_code FROM public.pmo_programmes pr
    LEFT JOIN public.pmo_portfolios pf ON pf.id = pr.portfolio_id WHERE pr.id = p_programme;
  SELECT rec.data ->> 'portfolio_code' INTO ben_pf FROM public.register_records rec
   WHERE rec.register_key = 'benefits_realization' AND rec.is_current AND rec.state <> 'voided'
     AND rec.entity_id = p_benefit LIMIT 1;
  IF ben_pf IS NOT NULL AND pf_code IS NOT NULL AND ben_pf IS DISTINCT FROM pf_code THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail',
      'The benefit belongs to another portfolio than the programme.'));
  END IF;
  INSERT INTO public.pmo_programme_benefits (programme_id, benefit_id, created_by)
  VALUES (p_programme, p_benefit, public.app_actor())
  ON CONFLICT (programme_id, benefit_id) DO NOTHING;
  PERFORM public.log_audit_write('pmo_programme_benefit_attach', 'programme', p_programme::text, NULL,
    jsonb_build_object('programme_id', p_programme, 'benefit_id', p_benefit), btrim(p_reason));
  RETURN public.pmo_programme_benefits_json(p_programme, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_programme_benefit_detach(
  p_programme uuid, p_benefit uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.pmo_programme_require_write(p_programme, 'manager');
  DELETE FROM public.pmo_programme_benefits
   WHERE programme_id = p_programme AND benefit_id = p_benefit;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('pmo_programme_benefit_detach', 'programme', p_programme::text, NULL,
    jsonb_build_object('programme_id', p_programme, 'benefit_id', p_benefit), btrim(p_reason));
  RETURN public.pmo_programme_benefits_json(p_programme, public.app_actor());
END $$;

-- ---------------------------------------------------------------- options
-- Selection lists for the Programs screen (items 3 and 189): everything is
-- picked by name/code; ids travel only as option values. Writers only
-- (admin or manager/director/sponsor of this program): the lists name
-- portfolio projects, position holders and unlinked benefits, which a
-- read-only coordinator or portfolio member does not need and must not
-- harvest. A project already in another program is absent (no leak, the
-- same rule as the attach door); a benefit linked anywhere is absent
-- (UNIQUE benefit_id, counted once).
CREATE OR REPLACE FUNCTION public.pmo_programme_options_json(p_programme uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pf_id uuid; pf_code text; role text; projs jsonb; cands jsonb; bens jsonb;
BEGIN
  SELECT pr.portfolio_id, pf.code INTO pf_id, pf_code
    FROM public.pmo_programmes pr
    LEFT JOIN public.pmo_portfolios pf ON pf.id = pr.portfolio_id
   WHERE pr.id = p_programme;
  IF pf_id IS NULL OR NOT public.pmo_programme_can_view(p_user, p_programme) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  role := public.pmo_programme_role_of(p_user, p_programme);
  IF NOT public.app_user_is_system_admin(p_user)
     AND coalesce(role, '') NOT IN ('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'Only the program manager or director of this program may read its selection options.'));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'project_id', pr.id, 'code', pr.code, 'name_en', pr.name_en,
           'name_ar', pr.name_ar, 'status', pr.status,
           'link_state', CASE WHEN pp.programme_id = p_programme
                              THEN 'in_this_programme' ELSE 'direct' END)
         ORDER BY pr.code), '[]'::jsonb)
    INTO projs
    FROM public.pmo_portfolio_projects pfj
    JOIN public.projects pr ON pr.id = pfj.project_id
    LEFT JOIN public.pmo_programme_projects pp ON pp.project_id = pr.id
   WHERE pfj.portfolio_id = pf_id
     AND (pp.programme_id IS NULL OR pp.programme_id = p_programme);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'user_id', c.user_id, 'role_code', c.role_code,
           'display_name', c.display_name, 'employee_id', c.employee_id,
           'already_assigned', EXISTS (
             SELECT 1 FROM public.pmo_programme_assignments pa
              WHERE pa.programme_id = p_programme AND pa.user_id = c.user_id
                AND pa.role_code = c.role_code
                AND pa.valid_from <= now() AND (pa.valid_to IS NULL OR pa.valid_to >= now())))
         ORDER BY c.role_code, c.display_name), '[]'::jsonb)
    INTO cands
    FROM (SELECT DISTINCT a.user_id, r.code AS role_code,
                 to_jsonb(u) ->> 'display_name' AS display_name,
                 to_jsonb(u) ->> 'employee_id' AS employee_id
            FROM public.user_role_assignments a
            JOIN public.roles r ON r.id = a.role_id
             AND r.code IN ('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR',
                            'PROGRAM_SPONSOR', 'PROGRAM_COORDINATOR')
            JOIN public.users u ON u.id = a.user_id
           WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to >= now())) c;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'benefit_id', rec.entity_id,
           'benefit_code', rec.data ->> 'benefit_code',
           'title', rec.data ->> 'title',
           'benefit_status', rec.data ->> 'status',
           'portfolio_code', rec.data ->> 'portfolio_code',
           'target_value', CASE WHEN (rec.data ->> 'target_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                                THEN (rec.data ->> 'target_value')::numeric END,
           'realized_value', CASE WHEN (rec.data ->> 'realized_value') ~ '^-?[0-9]+(\.[0-9]+)?$'
                                  THEN (rec.data ->> 'realized_value')::numeric END)
         ORDER BY rec.data ->> 'benefit_code'), '[]'::jsonb)
    INTO bens
    FROM public.register_records rec
   WHERE rec.register_key = 'benefits_realization' AND rec.is_current AND rec.state <> 'voided'
     AND (rec.data ->> 'portfolio_code' IS NULL
          OR pf_code IS NULL
          OR rec.data ->> 'portfolio_code' = pf_code)
     AND NOT EXISTS (SELECT 1 FROM public.pmo_programme_benefits pb
                      WHERE pb.benefit_id = rec.entity_id);
  RETURN jsonb_build_object(
    'programme_id', p_programme,
    'portfolio', jsonb_build_object('id', pf_id, 'code', pf_code),
    'projects', projs, 'assignment_candidates', cands, 'benefits_available', bens);
END $$;

-- ---------------------------------------------------------------- RLS and grants
DO $$
DECLARE t text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION 'no application/owner role exists; refusing to create RLS policies without a TO clause';
  END IF;
  FOREACH t IN ARRAY ARRAY['pmo_programmes', 'pmo_programme_projects',
                           'pmo_programme_assignments', 'pmo_programme_benefits'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = t AND policyname = 'rls_seed_write') THEN
      EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    END IF;
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH t IN ARRAY ARRAY['pmo_programme_assignments', 'pmo_programme_benefits'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
             THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_programme_assignments TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_programme_benefits TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'pmo_programme_role_of(uuid,uuid)', 'pmo_programme_can_view(uuid,uuid)',
      'pmo_programme_require_write(uuid,text)',
      'pmo_programme_visible_project_ids(uuid)',
      'pmo_programme_scope_allows_project(uuid,uuid)',
      'pmo_programme_scope_json(uuid,uuid)',
      'pmo_programme_json(uuid,uuid)', 'pmo_programmes_json(uuid)',
      'pmo_programme_rollup(uuid,uuid)',
      'pmo_portfolio_programmes_rollup(uuid,uuid)',
      'pmo_programme_save(uuid,uuid,text,text,text,uuid,text,text,text,integer,uuid,uuid,text,text,date,date,numeric,text)',
      'pmo_programme_project_add(uuid,uuid,text)',
      'pmo_programme_project_remove(uuid,uuid,text)',
      'pmo_programme_assignments_json(uuid,uuid)',
      'pmo_programme_assignment_save(uuid,uuid,text,text)',
      'pmo_programme_assignment_remove(uuid,uuid,text,text)',
      'pmo_programme_benefits_json(uuid,uuid)',
      'pmo_programme_benefit_attach(uuid,uuid,text)',
      'pmo_programme_benefit_detach(uuid,uuid,text)',
      'pmo_programme_options_json(uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage: assignment/benefit links are project data (delete,
-- part sites), classified and ordered before the sites like the 9690 links.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_programme_assignments''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor ||
      ', (''pmo_programme_assignments'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_programme_benefits'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_programme_assignments''' IN def) > 0 THEN
      found := true;
    ELSIF position('''pmo_scenarios'', ''pmo_programme_projects'', ''pmo_dependency_impacts''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''pmo_scenarios'', ''pmo_programme_projects'', ''pmo_dependency_impacts''',
        '''pmo_scenarios'', ''pmo_programme_assignments'', ''pmo_programme_benefits'', ''pmo_programme_projects'', ''pmo_dependency_impacts''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'programs_core_security_applied', 'workflow', NULL,
       jsonb_build_object('migration', 999770,
         'model', 'Portfolio <- pmo_programmes (optional) <- pmo_programme_projects <- Projects',
         'roles', jsonb_build_array('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR', 'PROGRAM_COORDINATOR'),
         'tables', jsonb_build_array('pmo_programme_assignments', 'pmo_programme_benefits'),
         'can_execute', false),
       'Programs part 1 core and security (migration 999770).'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'programs_core_security_applied');

-- Folded from duplicate carrier #4486 (zero-loss): COMPLETED status.
-- Widen the 9690 status CHECK without touching the applied migration.
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.pmo_programmes'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%on_hold%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.pmo_programmes DROP CONSTRAINT %I', c);
  END IF;
  ALTER TABLE public.pmo_programmes
    ADD CONSTRAINT pmo_programmes_status_check
    CHECK (status IN ('draft', 'active', 'on_hold', 'completed', 'closed'));
END $$;
