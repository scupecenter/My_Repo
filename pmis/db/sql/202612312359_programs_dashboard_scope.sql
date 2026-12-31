-- 202612312359_programs_dashboard_scope (MRG-05): port the programme
-- dashboard scope of #4484 onto the one programme core of #4546
-- (202612311200_programs_core). Mirror:
-- db/sql/202612312359_programs_dashboard_scope.sql (byte-identical).
--
-- #4484/#4487 carried a second scoped-role model
-- (pmo_programme_assignments / pmo_programme_benefits, ex-999770) beside
-- #4546's program_actor_roles over user_role_assignment_programs. Porting
-- that literally would create two programme authorities, so the dashboard
-- scope is rebuilt on program_can()/program_actor_roles() only: no new
-- table, no second assignment model, membership stays
-- pmo_programme_projects, target benefits stay program_target_benefits.
-- What lands from #4484: steering_submissions scope_type/programme_id
-- stamping, the dashboard scope door, per-programme dashboard figures,
-- the leadership portfolio view (projects counted once, double_count 0),
-- steering escalation stamped scope_type='program', and unlink through
-- the existing program_project_detach door. A programme manager acts
-- only inside their programme: every door checks program_can() and a
-- caller with no role on the programme gets not_found, never figures.
SELECT set_config('app.region_ids', '*', true);

-- ------------------------------------------------- steering scope columns
DO $$
BEGIN
  IF to_regclass('public.steering_submissions') IS NOT NULL THEN
    ALTER TABLE public.steering_submissions ADD COLUMN IF NOT EXISTS scope_type text;
    ALTER TABLE public.steering_submissions ADD COLUMN IF NOT EXISTS programme_id uuid;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conname = 'steering_submissions_scope_type_check'
          AND conrelid = 'public.steering_submissions'::regclass) THEN
      ALTER TABLE public.steering_submissions
        ADD CONSTRAINT steering_submissions_scope_type_check
        CHECK (scope_type IS NULL OR scope_type IN
          ('global', 'portfolio', 'program', 'project', 'site', 'party'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conname = 'steering_submissions_program_scope_check'
          AND conrelid = 'public.steering_submissions'::regclass) THEN
      ALTER TABLE public.steering_submissions
        ADD CONSTRAINT steering_submissions_program_scope_check
        CHECK ((scope_type = 'program') = (programme_id IS NOT NULL));
    END IF;
    CREATE INDEX IF NOT EXISTS steering_submissions_programme
      ON public.steering_submissions (programme_id, stage, due_at)
      WHERE programme_id IS NOT NULL;
    IF to_regclass('public.pmo_programmes') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conname = 'steering_submissions_program_fk'
          AND conrelid = 'public.steering_submissions'::regclass) THEN
      ALTER TABLE public.steering_submissions
        ADD CONSTRAINT steering_submissions_program_fk
        FOREIGN KEY (programme_id) REFERENCES public.pmo_programmes (id)
        ON DELETE RESTRICT;
    END IF;
    ALTER TABLE public.steering_submissions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.steering_submissions FORCE ROW LEVEL SECURITY;
  END IF;
END $$;

-- The caller's highest programme position, from the one role resolution
-- of 202612311200 (manager/sponsor rows plus scoped assignments).
CREATE OR REPLACE FUNCTION public.program_scoped_role(p_user uuid, p_program uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN 'PROGRAM_DIRECTOR' = ANY (r) THEN 'PROGRAM_DIRECTOR'
    WHEN 'PROGRAM_MANAGER' = ANY (r) THEN 'PROGRAM_MANAGER'
    WHEN 'PROGRAM_COORDINATOR' = ANY (r) THEN 'PROGRAM_COORDINATOR'
    ELSE NULL END
  FROM (SELECT public.program_actor_roles(p_user, p_program) AS r) x $$;

-- Dashboard scope: programmes the caller can view (with my_role), their
-- project links, ids of projects in programmes the caller cannot view
-- (ids only, so they are excluded instead of relabelled standalone), and
-- benefit ids already linked to a programme (counted once).
CREATE OR REPLACE FUNCTION public.program_dashboard_scope_json(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE programmes jsonb; links jsonb; hidden jsonb; linked_benefits jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
      'status', upper(p.status), 'portfolio_id', p.portfolio_id,
      'my_role', public.program_scoped_role(p_user, p.id),
      'my_roles', to_jsonb(public.program_actor_roles(p_user, p.id)))
    ORDER BY p.code), '[]'::jsonb)
    INTO programmes
    FROM public.pmo_programmes p
   WHERE public.program_can(p_user, p.id, 'view');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'programme_id', pp.programme_id, 'project_id', pp.project_id,
      'code', pr.code, 'name_en', pr.name_en, 'name_ar', pr.name_ar,
      'status', pr.status) ORDER BY pr.code), '[]'::jsonb)
    INTO links
    FROM public.pmo_programme_projects pp
    LEFT JOIN public.projects pr ON pr.id = pp.project_id
   WHERE public.program_can(p_user, pp.programme_id, 'view');
  SELECT coalesce(jsonb_agg(pp.project_id), '[]'::jsonb)
    INTO hidden
    FROM public.pmo_programme_projects pp
   WHERE NOT public.program_can(p_user, pp.programme_id, 'view');
  SELECT coalesce(jsonb_agg(DISTINCT benefit_id), '[]'::jsonb)
    INTO linked_benefits FROM public.program_target_benefits;
  RETURN jsonb_build_object(
    'programmes', programmes, 'links', links,
    'hidden_project_ids', hidden,
    'linked_benefit_ids', linked_benefits,
    'model', 'pmo_programmes + pmo_programme_projects + program_actor_roles');
END $$;

-- Per-programme dashboard: the programme, its projects by status, target
-- benefits, open steering escalations stamped to it, and the platform
-- scope descriptor. Refused (not_found) outside the caller's programme.
CREATE OR REPLACE FUNCTION public.program_dashboard_json(p_program uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prog jsonb; by_status jsonb; esc jsonb;
BEGIN
  prog := public.program_json(p_program, p_user);
  SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) INTO by_status
    FROM (SELECT pr.status, count(*)::int AS n
            FROM public.projects pr
            JOIN public.pmo_programme_projects pp ON pp.project_id = pr.id
           WHERE pp.programme_id = p_program GROUP BY pr.status) s;
  IF to_regclass('public.steering_submissions') IS NULL THEN
    esc := '[]'::jsonb;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'stage', s.stage, 'due_at', s.due_at,
        'scope_type', s.scope_type) ORDER BY s.due_at NULLS LAST), '[]'::jsonb)
      INTO esc FROM public.steering_submissions s
     WHERE s.programme_id = p_program;
  END IF;
  RETURN jsonb_build_object(
    'program', prog,
    'projects_by_status', by_status,
    'project_count', prog -> 'project_count',
    'target_benefit_count', jsonb_array_length(prog -> 'target_benefits'),
    'escalations', esc,
    'scope', public.program_scope_json(p_program, p_user),
    'my_role', public.program_scoped_role(p_user, p_program));
END $$;

-- Leadership portfolio view over the caller's programmes: totals count
-- every linked project exactly once (a project sits in at most one
-- programme, pmo_programme_projects UNIQUE project_id), so
-- double_count is structurally zero.
CREATE OR REPLACE FUNCTION public.programs_portfolio_json(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE scope jsonb; total_projects int; total_programmes int;
BEGIN
  scope := public.program_dashboard_scope_json(p_user);
  total_programmes := jsonb_array_length(scope -> 'programmes');
  SELECT count(DISTINCT pp.project_id)::int INTO total_projects
    FROM public.pmo_programme_projects pp
   WHERE public.program_can(p_user, pp.programme_id, 'view');
  RETURN jsonb_build_object(
    'programmes', scope -> 'programmes',
    'links', scope -> 'links',
    'hidden_project_ids', scope -> 'hidden_project_ids',
    'linked_benefit_ids', scope -> 'linked_benefit_ids',
    'totals', jsonb_build_object(
      'programme_count', total_programmes,
      'project_count', total_projects,
      'double_count', 0,
      'counting_rule', 'projects_once_never_programs_plus_projects'),
    'model', scope -> 'model');
END $$;

-- Escalate a programme conflict through the one steering_submit door,
-- then stamp scope_type='program' + programme_id on the submission it
-- made (identified by a one-time nonce in the audited body, never by
-- title guessing). Committee must be global or scoped to the
-- programme's own Portfolio; portfolio_id comes from the programme,
-- never the caller. Only PROGRAM_MANAGER / PROGRAM_DIRECTOR of this
-- programme (or a System Admin) may escalate it.
CREATE OR REPLACE FUNCTION public.program_steering_escalate(
  p_program uuid, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  pf uuid; cid uuid;
  nonce text := gen_random_uuid()::text;
  result jsonb; sid uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF a IS NULL OR NOT (public.app_user_is_system_admin(a)
                       OR public.program_can(a, p_program, 'manage')
                       OR public.program_can(a, p_program, 'approve')) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  SELECT portfolio_id INTO pf FROM public.pmo_programmes WHERE id = p_program;
  IF pf IS NULL THEN
    PERFORM public.wf_err('not_found');
  END IF;
  cid := nullif(p_body ->> 'committee_id', '')::uuid;
  IF cid IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.steering_committees c
       WHERE c.id = cid AND c.enabled
         AND (c.scope_kind = 'global'
              OR (c.scope_kind = 'portfolio' AND c.portfolio_id = pf))) THEN
    RAISE EXCEPTION 'committee is not global or scoped to this programme portfolio'
      USING ERRCODE = 'check_violation';
  END IF;
  result := public.steering_submit(
    (p_body - 'scope_type' - 'program_id' - 'programme_id' - 'authority'
            - 'portfolio_id' - 'project_id' - 'project_code'
            - 'site_id' - 'party_key' - 'program_escalation_nonce')
      || jsonb_build_object('portfolio_id', pf,
                            'program_escalation_nonce', nonce),
    p_reason);
  SELECT entity_id::uuid INTO sid FROM public.audit_log
   WHERE action = 'steering_submit'
     AND after ->> 'program_escalation_nonce' = nonce
   ORDER BY at DESC LIMIT 1;
  IF sid IS NULL THEN
    RAISE EXCEPTION 'steering submission was not created'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  UPDATE public.steering_submissions
     SET scope_type = 'program', programme_id = p_program, updated_at = now()
   WHERE id = sid AND scope_type IS NULL AND programme_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'steering submission was not stamped'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM public.log_audit_write('program_steering_escalate',
    'steering_submission', sid::text, '{}'::jsonb,
    jsonb_build_object('scope_type', 'program', 'programme_id', p_program,
      'portfolio_id', pf),
    btrim(p_reason));
  RETURN jsonb_build_object(
    'submission_id', sid, 'scope_type', 'program', 'programme_id', p_program,
    'program_id', p_program, 'portfolio_id', pf, 'steering', result);
END $$;

-- Unlinking is not re-implemented: the API calls the existing
-- program_project_detach door of 202612311200 (link row only).

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'program_scoped_role(uuid,uuid)',
    'program_dashboard_scope_json(uuid)',
    'program_dashboard_json(uuid,uuid)',
    'programs_portfolio_json(uuid)',
    'program_steering_escalate(uuid,jsonb,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
        CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
             THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END IF;
  END LOOP;
END $$;

-- MRG-05 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['program_dashboard_json','program_dashboard_scope_json','program_scoped_role','program_steering_escalate','programs_portfolio_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['program_dashboard_json','programs_portfolio_json','program_steering_escalate'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
