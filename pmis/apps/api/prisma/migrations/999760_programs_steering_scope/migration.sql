-- 999760_programs_steering_scope: Programs part 2 steering scope, rebuilt
-- on the part 1 core (#4487, migration 999770). Mirror:
-- db/sql/999760_programs_steering_scope.sql (kept byte-identical to
-- prisma/migrations/999760_programs_steering_scope/migration.sql).
-- Additive, SAFE TO REPEAT. No trigger is dropped, no guard/baseline weakening.
--
-- MODEL. Programs are pmo_programmes only (9690): there is no programs
-- table, no projects.program_id and no program_assignments. The one link
-- is pmo_programme_projects (UNIQUE project_id); no link row means the
-- project is standalone directly under its Portfolio. Scoped roles live in
-- pmo_programme_assignments (999770). This file sorts before 999770 in
-- lexicographic order, which is safe: the FK target pmo_programmes exists
-- since 9690, and every door below checks for the 999770 tables at call
-- time and refuses with object_not_in_prerequisite_state until part 1 is
-- merged. No second committee and no new committee table: program
-- conflicts escalate into the ONE existing steering committee (12340).
SELECT set_config('app.region_ids', '*', true);
DO $$
BEGIN
  IF to_regclass('public.steering_submissions') IS NOT NULL THEN
    ALTER TABLE public.steering_submissions
      ADD COLUMN IF NOT EXISTS scope_type text;
    ALTER TABLE public.steering_submissions
      ADD COLUMN IF NOT EXISTS program_id uuid;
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
        CHECK ((scope_type = 'program') = (program_id IS NOT NULL));
    END IF;
    CREATE INDEX IF NOT EXISTS steering_submissions_program
      ON public.steering_submissions (program_id, stage, due_at)
      WHERE program_id IS NOT NULL;
    -- Real FK to the one program model. pmo_programmes exists since 9690,
    -- so the key is unconditional here, never conditional on a parallel
    -- programs table. Deleting a program clears the scope, never the
    -- steering record.
    IF to_regclass('public.pmo_programmes') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conname = 'steering_submissions_program_fk'
          AND conrelid = 'public.steering_submissions'::regclass) THEN
      ALTER TABLE public.steering_submissions
        ADD CONSTRAINT steering_submissions_program_fk
        FOREIGN KEY (program_id) REFERENCES public.pmo_programmes (id)
        ON DELETE SET NULL;
    END IF;
    -- FORCE RLS stays exactly as 12340 set it; re-assert, never weaken.
    ALTER TABLE public.steering_submissions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.steering_submissions FORCE ROW LEVEL SECURITY;
  END IF;
END $$;

-- The caller's scoped program role, both halves required (assignment row
-- AND active engine assignment of the same code), or NULL. Defined here so
-- the steering doors do not depend on 999770's pmo_programme_role_of
-- existing at replay time; the rule is identical.
CREATE OR REPLACE FUNCTION public.program_scoped_role(p_user uuid, p_program uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE role text;
BEGIN
  IF to_regclass('public.pmo_programme_assignments') IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT pa.role_code INTO role
    FROM public.pmo_programme_assignments pa
    JOIN public.user_role_assignments a ON a.user_id = pa.user_id
    JOIN public.roles r ON r.id = a.role_id AND r.code = pa.role_code
   WHERE pa.programme_id = p_program AND pa.user_id = p_user
     AND pa.valid_from <= now() AND (pa.valid_to IS NULL OR pa.valid_to >= now())
     AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to >= now())
   ORDER BY CASE pa.role_code
              WHEN 'PROGRAM_DIRECTOR' THEN 0 WHEN 'PROGRAM_SPONSOR' THEN 1
              WHEN 'PROGRAM_MANAGER' THEN 2 ELSE 3 END
   LIMIT 1;
  RETURN role;
END $$;

-- Scope door for the dashboard: the programmes the caller can view (with
-- my_role), the project links of those programmes, and the ids of projects
-- that sit in a programme the caller cannot view (ids only, so the
-- dashboard excludes them instead of relabelling them standalone). Reads
-- the closed pmo_programme* tables through this definer door only.
CREATE OR REPLACE FUNCTION public.program_dashboard_scope_json(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE programmes jsonb; links jsonb; hidden jsonb;
BEGIN
  IF to_regclass('public.pmo_programme_assignments') IS NULL
     OR to_regprocedure('public.pmo_programme_can_view(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'programs core (part 1, migration 999770) is not merged yet'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
      'status', p.status, 'my_role', public.program_scoped_role(p_user, p.id))
    ORDER BY p.code), '[]'::jsonb)
    INTO programmes
    FROM public.pmo_programmes p
   WHERE public.pmo_programme_can_view(p_user, p.id);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'programme_id', pp.programme_id, 'project_id', pp.project_id)), '[]'::jsonb)
    INTO links
    FROM public.pmo_programme_projects pp
   WHERE public.pmo_programme_can_view(p_user, pp.programme_id);
  SELECT coalesce(jsonb_agg(pp.project_id), '[]'::jsonb)
    INTO hidden
    FROM public.pmo_programme_projects pp
   WHERE NOT public.pmo_programme_can_view(p_user, pp.programme_id);
  RETURN jsonb_build_object(
    'programmes', programmes, 'links', links,
    'hidden_project_ids', hidden,
    'model', 'pmo_programmes + pmo_programme_projects');
END $$;

-- Escalate a program conflict through the existing steering_submit door,
-- then stamp scope_type='program' + program_id on the submission it made.
-- The advisory lock serializes same-actor escalations so the stamp can
-- never land on another submission.
CREATE OR REPLACE FUNCTION public.program_steering_escalate(
  p_program uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE
  a uuid := public.app_actor();
  result jsonb;
  sid uuid;
BEGIN
  IF a IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF to_regclass('public.pmo_programmes') IS NULL
     OR to_regclass('public.pmo_programme_assignments') IS NULL THEN
    RAISE EXCEPTION 'programs core (part 1, migration 999770) is not merged yet'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_programmes WHERE id = p_program) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF public.program_scoped_role(a, p_program)
       NOT IN ('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('program_steering_escalate:' || a::text));
  result := public.steering_submit(
    (p_body - 'scope_type' - 'program_id' - 'authority'), p_reason);
  SELECT id INTO sid FROM public.steering_submissions
   WHERE presenter_id = a AND scope_type IS NULL AND program_id IS NULL
     AND title = p_body ->> 'title'
   ORDER BY created_at DESC, id DESC LIMIT 1;
  IF sid IS NULL THEN
    RAISE EXCEPTION 'steering submission was not created'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  UPDATE public.steering_submissions
     SET scope_type = 'program', program_id = p_program, updated_at = now()
   WHERE id = sid;
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('program_steering_escalate', 'steering_submission', sid::text,
      jsonb_build_object('scope_type', 'program', 'program_id', p_program,
        'authority', p_body -> 'authority'),
      btrim(p_reason));
  END IF;
  RETURN jsonb_build_object(
    'submission_id', sid, 'scope_type', 'program', 'program_id', p_program,
    'steering', result);
END $$;

-- Unlink a project from its program: deletes the pmo_programme_projects
-- link row only. Project data, the registers, Site Hub rows and history
-- are untouched; project_id never changes.
CREATE OR REPLACE FUNCTION public.program_project_unlink(
  p_program uuid, p_project uuid, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE
  a uuid := public.app_actor();
  changed integer;
BEGIN
  IF a IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'reason is required' USING ERRCODE = 'check_violation';
  END IF;
  IF to_regclass('public.pmo_programme_assignments') IS NULL
     OR to_regclass('public.pmo_programme_projects') IS NULL THEN
    RAISE EXCEPTION 'programs core (part 1, migration 999770) is not merged yet'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF public.program_scoped_role(a, p_program)
       NOT IN ('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR', 'PROGRAM_SPONSOR') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.pmo_programme_projects
   WHERE programme_id = p_program AND project_id = p_project;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed = 0 THEN
    RAISE EXCEPTION 'project is not in this program'
      USING ERRCODE = 'no_data_found';
  END IF;
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('program_project_unlink', 'project', p_project::text,
      jsonb_build_object('program_id', NULL, 'previous_program_id', p_program,
        'data_preserved', true),
      btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('project_id', p_project, 'program_id', NULL,
    'previous_program_id', p_program, 'data_preserved', true);
END $$;

-- Doors are closed: PUBLIC execute revoked, definer owner, app role only.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'program_scoped_role(uuid,uuid)',
      'program_dashboard_scope_json(uuid)',
      'program_steering_escalate(uuid,jsonb,text)',
      'program_project_unlink(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    SELECT 'programs_steering_scope_applied', 'workflow', NULL,
      jsonb_build_object('migration', 999760, 'scope_type', 'program',
        'model', 'pmo_programmes', 'fk', 'steering_submissions_program_fk'),
      'Programs part 2 steering scope on pmo_programmes (migration 999760).'
    WHERE NOT EXISTS (SELECT 1 FROM public.audit_log
                       WHERE action = 'programs_steering_scope_applied');
  END IF;
END $$;
