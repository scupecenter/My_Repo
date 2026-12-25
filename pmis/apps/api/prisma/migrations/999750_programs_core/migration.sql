-- 999750_programs_core (Master item 189, decision 605): Programs core and security.
-- Mirror: db/sql/999750_programs_core.sql (kept byte-identical).
--
-- WHAT ALREADY EXISTS (verified on main 49e8f2d3c07f, so nothing is rebuilt):
--   pmo_programmes (9690: portfolio_id FK to pmo_portfolios, code, name_ar, name_en,
--   description_ar/en, manager_id, sponsor_id, planned_start/planned_end,
--   status draft|active|on_hold|closed), pmo_programme_projects (UNIQUE project_id),
--   and the /pmo-features/programmes API. There is no src/programs module and no
--   /programs surface beside portfolios / portfolio-insight / pmo-benefits.
-- WHAT THIS ADDS (the missing core only, no parallel table or engine):
--   1. Status COMPLETED joins DRAFT|ACTIVE|ON_HOLD|CLOSED (stored lowercase, as the
--      existing rows are; the /programs API speaks the uppercase names).
--   2. projects.program_id: nullable FK to pmo_programmes, backfilled from
--      pmo_programme_projects and kept in step with it by two sync triggers.
--      Detaching is program_id = NULL only: no project row, Site Hub row,
--      custody_transfers row or register record is ever deleted by attach/detach.
--      Programs are optional: a project works under its Portfolio with no program.
--      project_id, the 43 registers and Site Hub are untouched.
--   3. program_target_benefits: target benefits linked to the existing pmo-benefits
--      register (benefits_realization; validated through pmo_benefit_exists, 9646).
--      No second benefits table.
--   4. Positions PROGRAM_MANAGER / PROGRAM_DIRECTOR (the sponsor) /
--      PROGRAM_COORDINATOR seeded in the existing roles engine (12311/12711
--      pattern, least privilege), scoped per program through
--      user_role_assignment_programs (the 12312 assignment-scope pattern).
--      program_actor_roles() resolves manager_id/sponsor_id plus scoped
--      assignments; every door below checks it. FORCE RLS on program_id.
--   5. No double counting: portfolio_program_rollup() aggregates the portfolio's
--      projects exactly once (in-program + standalone = total, double_count = 0).
--      Programs are a grouping view over projects, never an extra amount.
--   6. Escalation delegates to steering_submit (12340) with pinned evidence;
--      approval ceilings read governance.authority_matrix (12705). Neither is
--      re-implemented here, and steering_submit re-checks its own membership.
--   7. Shared platform services read one scope descriptor, program_scope_json():
--      notifications, reports, export, rules, automation, search, audit,
--      documents, integrations and Connect filter by its project_ids under the
--      caller's own rights; AI/Ask carries can_execute = false, always.
-- HARD LIMIT: joining a program grants nothing else. No door here widens FORCE
-- RLS, releases a hold (#4452), closes FAC, or changes contract_owner; those
-- stay with their own formal permissions, and the negative tests prove it.
-- On-Premise, project_id + contractors + FORCE RLS + signed licence; no
-- tenant_id, no SaaS metering. Additive, safe to repeat, drops no trigger,
-- weakens no baseline or guard, edits no applied migration.
-- 999750 verified free on main, in docs/reference/migration-reservations.md and
-- in the O&M/ALM carriers #4461-#4483 (999615/999688/999720-999744/999812/999990).
-- It sorts after 9643/9646/9690/12311/12312/12340/12705/12711 and before the
-- 9997 policy sweep and the 9998 definer patch, so both stay final.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- status
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE conname = 'pmo_programmes_status_check'
               AND conrelid = 'public.pmo_programmes'::regclass) THEN
    ALTER TABLE public.pmo_programmes DROP CONSTRAINT pmo_programmes_status_check;
  END IF;
  ALTER TABLE public.pmo_programmes ADD CONSTRAINT pmo_programmes_status_check
    CHECK (status IN ('draft', 'active', 'on_hold', 'completed', 'closed'));
END $$;

-- ---------------------------------------------------------------- projects.program_id
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS program_id uuid REFERENCES public.pmo_programmes (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS projects_program ON public.projects (program_id);

-- Backfill from the existing link table (one program per project, UNIQUE there).
UPDATE public.projects pr SET program_id = pp.programme_id
FROM public.pmo_programme_projects pp
WHERE pp.project_id = pr.id AND pr.program_id IS DISTINCT FROM pp.programme_id;

-- Keep the column and the link table in step, whichever door writes. The
-- distinct-checks make each trigger a no-op for the other's write, so the pair
-- cannot recurse. Detach only ever nulls the column / removes the link row.
CREATE OR REPLACE FUNCTION public.program_project_sync_from_project() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.program_id IS NULL THEN
    DELETE FROM public.pmo_programme_projects WHERE project_id = NEW.id;
  ELSE
    DELETE FROM public.pmo_programme_projects
     WHERE project_id = NEW.id AND programme_id IS DISTINCT FROM NEW.program_id;
    INSERT INTO public.pmo_programme_projects (programme_id, project_id)
    VALUES (NEW.program_id, NEW.id)
    ON CONFLICT (programme_id, project_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.program_project_sync_from_link() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.projects SET program_id = NULL
     WHERE id = OLD.project_id AND program_id = OLD.programme_id;
    RETURN OLD;
  END IF;
  UPDATE public.projects SET program_id = NEW.programme_id
   WHERE id = NEW.project_id AND program_id IS DISTINCT FROM NEW.programme_id;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'program_project_sync_from_project' AND NOT tgisinternal) THEN
    CREATE TRIGGER program_project_sync_from_project
      AFTER UPDATE OF program_id ON public.projects
      FOR EACH ROW WHEN (OLD.program_id IS DISTINCT FROM NEW.program_id)
      EXECUTE FUNCTION public.program_project_sync_from_project();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'program_project_sync_from_link' AND NOT tgisinternal) THEN
    CREATE TRIGGER program_project_sync_from_link
      AFTER INSERT OR UPDATE OR DELETE ON public.pmo_programme_projects
      FOR EACH ROW EXECUTE FUNCTION public.program_project_sync_from_link();
  END IF;
END $$;

-- ---------------------------------------------------------------- target benefits
CREATE TABLE IF NOT EXISTS public.program_target_benefits (
  program_id uuid NOT NULL REFERENCES public.pmo_programmes (id) ON DELETE CASCADE,
  benefit_id uuid NOT NULL,
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (program_id, benefit_id)
);
CREATE INDEX IF NOT EXISTS program_target_benefits_benefit
  ON public.program_target_benefits (benefit_id);

-- ---------------------------------------------------------------- assignment scope
CREATE TABLE IF NOT EXISTS public.user_role_assignment_programs (
  assignment_id uuid NOT NULL REFERENCES public.user_role_assignments (id) ON DELETE CASCADE,
  program_id    uuid NOT NULL REFERENCES public.pmo_programmes (id) ON DELETE CASCADE,
  PRIMARY KEY (assignment_id, program_id)
);
CREATE INDEX IF NOT EXISTS user_role_assignment_programs_program
  ON public.user_role_assignment_programs (program_id);

-- ---------------------------------------------------------------- positions
-- Existing roles engine only (12311/12711): least privilege, no default regions
-- or modules, grants only through the named existing profile. PROGRAM_DIRECTOR
-- is the sponsor position; sponsor_id on the program row also resolves to it.
INSERT INTO public.roles (code, name_en, name_ar, description_en, description_ar, team,
                          default_profile_id, default_all_regions, default_all_modules,
                          can_hold_matrix_levels, sort, dashboard_tabs)
SELECT v.code, v.name_en, v.name_ar, v.desc_en, v.desc_ar, 'none'::"TeamKind",
       (SELECT id FROM public.permission_profiles WHERE code = v.profile),
       false, false, v.can_hold, v.sort, ARRAY['pmo','cw','te']
FROM (VALUES
  ('PROGRAM_MANAGER', 'Program Manager', 'مدير البرنامج',
   'Manages the programs assigned to them: attach/detach projects within permission, program dashboard and reports, target benefits, steering escalation. Program scope only; no custody, FAC, hold or contract-owner rights.',
   'يدير البرامج المسندة إليه: ضم وفك المشاريع وفق الصلاحية، داشبورد وتقارير البرنامج، المنافع المستهدفة، والتصعيد إلى لجنة التوجيه. نطاق البرنامج فقط دون حقوق عهدة أو FAC أو احتجاز أو مالك عقد.',
   'project_manager', 800, true),
  ('PROGRAM_DIRECTOR', 'Program Director (Sponsor)', 'مدير البرنامج التنفيذي (الراعي)',
   'Program sponsor: oversight and approval inside the authority_matrix ceiling; beyond it the steering committee decides.',
   'راعي البرنامج: إشراف واعتماد داخل سقف مصفوفة السلطة، وما تجاوزه تقرره لجنة التوجيه.',
   'governance_approver', 810, true),
  ('PROGRAM_COORDINATOR', 'Program Coordinator', 'منسق البرنامج',
   'Follows up, reports and coordinates inside the assigned program scope; no approval of own work.',
   'يتابع ويرفع التقارير وينسق داخل نطاق البرنامج المسند دون اعتماد عمله.',
   'reviewer', 820, false)
) AS v(code, name_en, name_ar, desc_en, desc_ar, profile, sort, can_hold)
WHERE EXISTS (SELECT 1 FROM public.permission_profiles WHERE code = v.profile)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------- role resolution
-- The program roles one user holds on one program: the row's manager/sponsor
-- plus active assignments of the three positions scoped to this program.
-- A System Admin resolves to all three (existing rule, never widened here).
CREATE OR REPLACE FUNCTION public.program_actor_roles(p_user uuid, p_program uuid)
RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN public.app_user_is_system_admin(p_user)
              THEN ARRAY['PROGRAM_MANAGER','PROGRAM_DIRECTOR','PROGRAM_COORDINATOR']
              ELSE coalesce(array_agg(DISTINCT r), ARRAY[]::text[]) END
  FROM (
    SELECT 'PROGRAM_MANAGER' AS r FROM public.pmo_programmes p
     WHERE p.id = p_program AND p.manager_id = p_user
    UNION ALL
    SELECT 'PROGRAM_DIRECTOR' FROM public.pmo_programmes p
     WHERE p.id = p_program AND p.sponsor_id = p_user
    UNION ALL
    SELECT ro.code FROM public.user_role_assignments a
      JOIN public.roles ro ON ro.id = a.role_id
      JOIN public.user_role_assignment_programs ap ON ap.assignment_id = a.id
     WHERE a.user_id = p_user AND ap.program_id = p_program
       AND ro.code IN ('PROGRAM_MANAGER','PROGRAM_DIRECTOR','PROGRAM_COORDINATOR')
       AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
  ) x $$;

CREATE OR REPLACE FUNCTION public.program_can(p_user uuid, p_program uuid, p_need text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_need
    WHEN 'view' THEN cardinality(public.program_actor_roles(p_user, p_program)) > 0
                     OR public.pmo_features_can_view_portfolio(p_user,
                          (SELECT portfolio_id FROM public.pmo_programmes WHERE id = p_program))
    WHEN 'manage' THEN 'PROGRAM_MANAGER' = ANY (public.program_actor_roles(p_user, p_program))
    WHEN 'approve' THEN 'PROGRAM_DIRECTOR' = ANY (public.program_actor_roles(p_user, p_program))
    WHEN 'coordinate' THEN cardinality(public.program_actor_roles(p_user, p_program)) > 0
    ELSE false END $$;

-- ---------------------------------------------------------------- readers
CREATE OR REPLACE FUNCTION public.program_json(p_program uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', p.id, 'portfolio_id', p.portfolio_id, 'code', p.code,
      'name_ar', p.name_ar, 'name_en', p.name_en,
      'description_ar', p.description_ar, 'description_en', p.description_en,
      'description', coalesce(p.description_ar, p.description_en),
      'program_manager_id', p.manager_id, 'sponsor_id', p.sponsor_id,
      'benefits_owner_id', p.benefits_owner_id,
      'status', upper(p.status), 'lifecycle_stage', p.lifecycle_stage,
      'start_date', p.planned_start, 'end_date', p.planned_end,
      'budget_amount', p.budget_amount, 'budget_currency', p.budget_currency,
      'target_benefits', coalesce((SELECT jsonb_agg(tb.benefit_id ORDER BY tb.created_at)
                                     FROM public.program_target_benefits tb
                                    WHERE tb.program_id = p.id), '[]'::jsonb),
      'projects', coalesce((SELECT jsonb_agg(jsonb_build_object(
                              'project_id', pr.id, 'code', pr.code,
                              'name_en', pr.name_en, 'name_ar', pr.name_ar,
                              'status', pr.status) ORDER BY pr.code)
                              FROM public.projects pr WHERE pr.program_id = p.id), '[]'::jsonb),
      'project_count', (SELECT count(*)::int FROM public.projects pr WHERE pr.program_id = p.id),
      'my_roles', to_jsonb(public.program_actor_roles(p_user, p.id)),
      'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at)
    INTO r FROM public.pmo_programmes p WHERE p.id = p_program;
  IF r IS NULL OR NOT public.program_can(p_user, p_program, 'view') THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.programs_json(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(public.program_json(p.id, p_user) ORDER BY p.code), '[]'::jsonb)
    INTO rows FROM public.pmo_programmes p
   WHERE public.program_can(p_user, p.id, 'view');
  RETURN jsonb_build_object('items', rows, 'total', jsonb_array_length(rows),
                            'optional_layer', true);
END $$;

-- The one scope descriptor every shared service filters by. It carries ids
-- only and grants nothing: each service still applies the caller's own rights
-- (FORCE RLS on project_id/program_id). AI/Ask can never execute.
CREATE OR REPLACE FUNCTION public.program_scope_json(p_program uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pmo_programmes WHERE id = p_program)
     OR NOT public.program_can(p_user, p_program, 'view') THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN jsonb_build_object(
    'program_id', p_program,
    'portfolio_id', (SELECT portfolio_id FROM public.pmo_programmes WHERE id = p_program),
    'project_ids', coalesce((SELECT jsonb_agg(pr.id ORDER BY pr.code)
                               FROM public.projects pr WHERE pr.program_id = p_program), '[]'::jsonb),
    'my_roles', to_jsonb(public.program_actor_roles(p_user, p_program)),
    'services', jsonb_build_object(
      'notifications', 'program_id', 'reports', 'program_id', 'export', 'program_id',
      'rules', 'program_id', 'automation', 'program_id', 'search', 'program_id',
      'audit', 'program_id', 'documents', 'program_id', 'integrations', 'program_id',
      'connect', 'program_id'),
    'ai', jsonb_build_object('can_execute', false, 'hitl_required', true),
    'grants_nothing_else', jsonb_build_object(
      'force_rls_bypass', false, 'hold_release', false,
      'fac_close', false, 'contract_owner_change', false));
END $$;

-- Portfolio totals count each project once. Programs group projects; they are
-- never added on top of them, so double_count is structurally zero.
CREATE OR REPLACE FUNCTION public.portfolio_program_rollup(p_portfolio uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE total int; in_program int; standalone int; programs int;
BEGIN
  IF NOT public.pmo_features_can_view_portfolio(p_user, p_portfolio) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  SELECT count(DISTINCT pr.id)::int,
         count(DISTINCT pr.id) FILTER (WHERE pr.program_id IS NOT NULL)::int,
         count(DISTINCT pr.id) FILTER (WHERE pr.program_id IS NULL)::int
    INTO total, in_program, standalone
    FROM public.pmo_portfolio_projects pf
    JOIN public.projects pr ON pr.id = pf.project_id
   WHERE pf.portfolio_id = p_portfolio;
  SELECT count(*)::int INTO programs FROM public.pmo_programmes WHERE portfolio_id = p_portfolio;
  RETURN jsonb_build_object(
    'portfolio_id', p_portfolio, 'program_count', programs,
    'project_count', total, 'projects_in_programs', in_program,
    'projects_standalone', standalone,
    'double_count', (in_program + standalone) - total,
    'counting_rule', 'projects_once_never_programs_plus_projects');
END $$;

-- Approval ceiling from governance.authority_matrix (12705): read, never copied.
CREATE OR REPLACE FUNCTION public.program_authority_check(p_kind text, p_amount numeric)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; row_cfg jsonb; ceiling numeric;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'governance.authority_matrix';
  IF cfg IS NULL OR NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('kind', p_kind, 'amount', p_amount,
      'within_ceiling', true, 'basis', 'authority_matrix_off',
      'steering_required', false);
  END IF;
  SELECT e INTO row_cfg FROM jsonb_array_elements(coalesce(cfg -> 'rows', '[]'::jsonb)) e
   WHERE e ->> 'kind' = p_kind LIMIT 1;
  ceiling := nullif(row_cfg ->> 'max_amount', '')::numeric;
  RETURN jsonb_build_object('kind', p_kind, 'amount', p_amount, 'ceiling', ceiling,
    'within_ceiling', ceiling IS NULL OR p_amount IS NULL OR p_amount <= ceiling,
    'always_committee', coalesce((row_cfg ->> 'always_committee')::boolean, false),
    'steering_required', coalesce((row_cfg ->> 'always_committee')::boolean, false)
      OR (ceiling IS NOT NULL AND p_amount IS NOT NULL AND p_amount > ceiling),
    'basis', 'governance.authority_matrix');
END $$;

-- ---------------------------------------------------------------- writers
-- Create/update: a System Admin / admin.settings editor, or the program's own
-- manager/director for an existing program. Reason + If-Match + audit + Outbox.
CREATE OR REPLACE FUNCTION public.program_save(
  p_id uuid, p_portfolio_id uuid, p_code text, p_name_ar text, p_name_en text,
  p_description_ar text, p_description_en text, p_program_manager_id uuid,
  p_sponsor_id uuid, p_status text, p_start_date date, p_end_date date,
  p_target_benefits uuid[], p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); nid uuid; st text := lower(coalesce(p_status, 'draft'));
        before jsonb; after jsonb; b uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF actor IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_id IS NULL THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  ELSIF NOT (public.app_user_is_system_admin(actor)
             OR public.program_can(actor, p_id, 'manage')
             OR public.program_can(actor, p_id, 'approve')) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF st NOT IN ('draft', 'active', 'on_hold', 'completed', 'closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/status', 'invalid',
        'DRAFT, ACTIVE, ON_HOLD, COMPLETED or CLOSED.'))));
  END IF;
  IF p_code IS NULL OR char_length(btrim(p_code)) NOT BETWEEN 1 AND 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/code', 'invalid', '1 to 40 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios WHERE id = p_portfolio_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/portfolio_id', 'unknown', 'No such portfolio.'))));
  END IF;
  IF p_program_manager_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_program_manager_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/program_manager_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_sponsor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_sponsor_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/sponsor_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_start_date IS NOT NULL AND p_end_date IS NOT NULL AND p_end_date < p_start_date THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/end_date', 'invalid', 'End date is before start date.'))));
  END IF;
  FOREACH b IN ARRAY coalesce(p_target_benefits, ARRAY[]::uuid[]) LOOP
    IF NOT public.pmo_benefit_exists(b) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/target_benefits', 'unknown',
          'No such benefit in the pmo-benefits register.'))));
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.pmo_programmes p
              WHERE p.code = btrim(p_code) AND p.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A program with this code exists.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_programmes (portfolio_id, code, name_en, name_ar, manager_id,
      sponsor_id, description_en, description_ar, planned_start, planned_end, status, created_by)
    VALUES (p_portfolio_id, btrim(p_code), btrim(p_name_en),
      NULLIF(btrim(coalesce(p_name_ar, '')), ''), p_program_manager_id, p_sponsor_id,
      NULLIF(btrim(coalesce(p_description_en, '')), ''),
      NULLIF(btrim(coalesce(p_description_ar, '')), ''),
      p_start_date, p_end_date, st, actor)
    RETURNING id INTO nid;
  ELSE
    PERFORM 1 FROM public.pmo_programmes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <>
       (SELECT row_version FROM public.pmo_programmes WHERE id = p_id) THEN
      PERFORM public.wf_err('precondition_failed');
    END IF;
    IF EXISTS (SELECT 1 FROM public.projects pr
                 JOIN public.pmo_portfolio_projects x ON x.project_id = pr.id
                WHERE pr.program_id = p_id AND x.portfolio_id IS DISTINCT FROM p_portfolio_id) THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail',
        'Program projects belong to another portfolio; detach them first.'));
    END IF;
    before := public.program_json(p_id, actor);
    UPDATE public.pmo_programmes SET portfolio_id = p_portfolio_id, code = btrim(p_code),
      name_en = btrim(p_name_en), name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''),
      manager_id = p_program_manager_id, sponsor_id = p_sponsor_id,
      description_en = NULLIF(btrim(coalesce(p_description_en, '')), ''),
      description_ar = NULLIF(btrim(coalesce(p_description_ar, '')), ''),
      planned_start = p_start_date, planned_end = p_end_date, status = st,
      updated_at = now(), row_version = row_version + 1
     WHERE id = p_id;
    nid := p_id;
  END IF;
  DELETE FROM public.program_target_benefits WHERE program_id = nid;
  INSERT INTO public.program_target_benefits (program_id, benefit_id, created_by)
  SELECT nid, x, actor FROM unnest(coalesce(p_target_benefits, ARRAY[]::uuid[])) x
  ON CONFLICT DO NOTHING;
  after := public.program_json(nid, actor);
  PERFORM public.log_audit_write(
    CASE WHEN p_id IS NULL THEN 'program_create' ELSE 'program_update' END,
    'program', nid::text, before, after, btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'programs', 'program_changed',
        jsonb_build_object('occurrence_key', 'program:' || nid::text || ':v' || (after ->> 'row_version'),
          'program_id', nid::text, 'portfolio_id', p_portfolio_id::text, 'status', upper(st)),
        'program:' || nid::text || ':v' || (after ->> 'row_version');
  END IF;
  RETURN after;
END $$;

-- Attach: the program manager (or admin) only, the project must sit in the
-- program's portfolio, and a project already in another program is refused
-- (detach first; never silently moved). Grants the project nothing else.
CREATE OR REPLACE FUNCTION public.program_project_attach(
  p_program uuid, p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); pf uuid; cur uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF actor IS NULL OR NOT (public.app_user_is_system_admin(actor)
                           OR public.program_can(actor, p_program, 'manage')) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  SELECT portfolio_id INTO pf FROM public.pmo_programmes WHERE id = p_program;
  IF pf IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT program_id INTO cur FROM public.projects WHERE id = p_project;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/project_id', 'unknown', 'No such project.'))));
  END IF;
  IF cur IS NOT NULL AND cur IS DISTINCT FROM p_program THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail',
      'The project is already in another program; detach it first.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_projects x
                  WHERE x.project_id = p_project AND x.portfolio_id = pf) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail',
      'The project must belong to the program portfolio before it joins the program.'));
  END IF;
  UPDATE public.projects SET program_id = p_program WHERE id = p_project;
  PERFORM public.log_audit_write('program_project_attach', 'program', p_program::text, NULL,
    jsonb_build_object('program_id', p_program, 'project_id', p_project), btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'programs', 'program_project_attached',
        jsonb_build_object('occurrence_key',
          'program-attach:' || p_program::text || ':' || p_project::text,
          'program_id', p_program::text, 'project_id', p_project::text),
        'program-attach:' || p_program::text || ':' || p_project::text;
  END IF;
  RETURN public.program_json(p_program, actor);
END $$;

-- Detach is NULL only. The project, its Site Hub rows, custody and registers
-- are not read, moved or deleted here.
CREATE OR REPLACE FUNCTION public.program_project_detach(
  p_program uuid, p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF actor IS NULL OR NOT (public.app_user_is_system_admin(actor)
                           OR public.program_can(actor, p_program, 'manage')) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects
                  WHERE id = p_project AND program_id = p_program) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  UPDATE public.projects SET program_id = NULL WHERE id = p_project;
  PERFORM public.log_audit_write('program_project_detach', 'program', p_program::text, NULL,
    jsonb_build_object('program_id', p_program, 'project_id', p_project), btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      USING 'programs', 'program_project_detached',
        jsonb_build_object('occurrence_key',
          'program-detach:' || p_program::text || ':' || p_project::text,
          'program_id', p_program::text, 'project_id', p_project::text),
        'program-detach:' || p_program::text || ':' || p_project::text;
  END IF;
  RETURN public.program_json(p_program, actor);
END $$;

-- Scope one existing assignment to programs (admin only). The assignment
-- itself is created by the identity engine; this only names its programs.
CREATE OR REPLACE FUNCTION public.program_assignment_scope_set(
  p_assignment uuid, p_programs uuid[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.user_role_assignments a
                   JOIN public.roles ro ON ro.id = a.role_id
                  WHERE a.id = p_assignment
                    AND ro.code IN ('PROGRAM_MANAGER','PROGRAM_DIRECTOR','PROGRAM_COORDINATOR')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/assignment_id', 'invalid',
        'The assignment must hold a PROGRAM_* position.'))));
  END IF;
  DELETE FROM public.user_role_assignment_programs WHERE assignment_id = p_assignment;
  INSERT INTO public.user_role_assignment_programs (assignment_id, program_id)
  SELECT p_assignment, x FROM unnest(coalesce(p_programs, ARRAY[]::uuid[])) x
  ON CONFLICT DO NOTHING;
  PERFORM public.log_audit_write('program_assignment_scope_set', 'program', p_assignment::text,
    NULL, jsonb_build_object('assignment_id', p_assignment,
      'program_ids', to_jsonb(coalesce(p_programs, ARRAY[]::uuid[]))), btrim(p_reason));
  RETURN jsonb_build_object('assignment_id', p_assignment,
    'program_ids', to_jsonb(coalesce(p_programs, ARRAY[]::uuid[])));
END $$;

-- Escalate to the steering committee (12340) under the authority ceiling
-- (12705). steering_submit re-checks committee membership/settings itself;
-- being a program manager alone never bypasses it.
CREATE OR REPLACE FUNCTION public.program_escalate(
  p_program uuid, p_committee uuid, p_kind text, p_title text, p_summary text,
  p_amount numeric, p_currency text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); prog jsonb; auth jsonb; sub jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF actor IS NULL OR NOT (public.app_user_is_system_admin(actor)
                           OR public.program_can(actor, p_program, 'manage')
                           OR public.program_can(actor, p_program, 'approve')) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  prog := public.program_json(p_program, actor);
  auth := public.program_authority_check(coalesce(p_kind, 'report'), p_amount);
  sub := public.steering_submit(jsonb_build_object(
    'committee_id', p_committee, 'kind', coalesce(p_kind, 'report'),
    'title', p_title, 'summary', coalesce(p_summary, ''),
    'portfolio_id', prog ->> 'portfolio_id',
    'sponsor_id', prog ->> 'sponsor_id',
    'amount', p_amount, 'currency', p_currency,
    'exceeds_pmo_delegation', (auth ->> 'steering_required')::boolean,
    'delegation_basis', 'program ' || (prog ->> 'code') || ' authority: ' || auth::text,
    'evidence', jsonb_build_array(jsonb_build_object(
      'kind', 'program', 'ref', p_program::text, 'ref_kind', 'program',
      'version_label', 'v' || (prog ->> 'row_version'),
      'content_text', prog::text, 'title', 'Program ' || (prog ->> 'code')))),
    p_reason);
  PERFORM public.log_audit_write('program_escalate', 'program', p_program::text, NULL,
    jsonb_build_object('program_id', p_program, 'authority', auth,
      'submission_id', sub ->> 'id'), btrim(p_reason));
  RETURN jsonb_build_object('program_id', p_program, 'authority', auth, 'submission', sub);
END $$;

-- ---------------------------------------------------------------- RLS + grants
-- Definer-only tables, FORCE RLS, no app-role table grant (9690/999685 pattern;
-- app_grants.sql repeats the revoke on every deploy).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['program_target_benefits', 'user_role_assignment_programs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
             THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END IF;
  END LOOP;
  EXECUTE 'GRANT SELECT, DELETE ON public.program_target_benefits TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.user_role_assignment_programs TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'program_actor_roles(uuid,uuid)', 'program_can(uuid,uuid,text)',
    'program_json(uuid,uuid)', 'programs_json(uuid)',
    'program_scope_json(uuid,uuid)', 'portfolio_program_rollup(uuid,uuid)',
    'program_authority_check(text,numeric)',
    'program_save(uuid,uuid,text,text,text,text,text,uuid,uuid,text,date,date,uuid[],text,integer)',
    'program_project_attach(uuid,uuid,text)', 'program_project_detach(uuid,uuid,text)',
    'program_assignment_scope_set(uuid,uuid[],text)',
    'program_escalate(uuid,uuid,text,text,text,numeric,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
        CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
             THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['program_project_sync_from_project()',
                           'program_project_sync_from_link()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- data reset
-- Classification (0152 pattern): target benefits and assignment scope are
-- project data (DELETE, part 'sites'); programs themselves stay KEEP (9690).
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''program_target_benefits''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found';
    END IF;
    EXECUTE replace(def, anchor, anchor
      || ', (''program_target_benefits'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')'
      || ', (''user_role_assignment_programs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc
            WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''program_target_benefits''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''',
        '''program_target_benefits'', ''user_role_assignment_programs'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'programs_core_applied', 'workflow', NULL,
       jsonb_build_object('migration', 999750, 'item', 189,
         'note', 'Programs core completed on pmo_programmes (9690): COMPLETED status, projects.program_id, target benefits, PROGRAM_* positions with program-scoped assignments, zero double counting, steering escalation under authority_matrix.'),
       'Programs core (migration 999750).'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'programs_core_applied');
