-- 999760_programs_steering_scope: Programs part 2 steering scope.
-- Mirror: db/sql/999760_programs_steering_scope.sql (kept byte-identical to
-- prisma/migrations/999760_programs_steering_scope/migration.sql).
-- Additive, SAFE TO REPEAT. No DROP TRIGGER, no guard/baseline weakening.
--
-- WHAT THIS ADDS. Program conflicts (cross-project, resource, budget,
-- benefits risk) escalate into the ONE existing steering committee
-- (12340 steering_*): steering_submissions gains scope_type + program_id
-- so a submission can be scoped to a program. No second committee and no
-- new committee table. The authority matrix (12705) routing is computed
-- by the API and recorded on the submission body; the steering door keeps
-- computing delegation itself.
--
-- Programs core (part 1, feat/programs-core) owns `programs`,
-- projects.program_id, pmo-benefits and the PROGRAM_MANAGER /
-- PROGRAM_DIRECTOR / PROGRAM_COORDINATOR positions under FORCE RLS. This
-- migration creates none of those; the foreign key to programs is added
-- only when that table already exists, so this file replays safely before
-- or after the core union.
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
    IF to_regclass('public.programs') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conname = 'steering_submissions_program_fk'
          AND conrelid = 'public.steering_submissions'::regclass) THEN
      ALTER TABLE public.steering_submissions
        ADD CONSTRAINT steering_submissions_program_fk
        FOREIGN KEY (program_id) REFERENCES public.programs (id)
        ON DELETE SET NULL;
    END IF;
    -- FORCE RLS stays exactly as 12340 set it; re-assert, never weaken.
    ALTER TABLE public.steering_submissions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.steering_submissions FORCE ROW LEVEL SECURITY;
  END IF;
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
  IF to_regclass('public.programs') IS NULL
     OR to_regclass('public.program_assignments') IS NULL THEN
    RAISE EXCEPTION 'programs core (part 1) is not merged yet'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.program_assignments
      WHERE program_id = p_program AND user_id = a
        AND position IN ('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR')) THEN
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

-- Unlink a project from its program: clears projects.program_id only.
-- Project data, the 43 registers, Site Hub rows and history are untouched.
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
  IF to_regclass('public.program_assignments') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'projects'
          AND column_name = 'program_id') THEN
    RAISE EXCEPTION 'programs core (part 1) is not merged yet'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.program_assignments
      WHERE program_id = p_program AND user_id = a
        AND position IN ('PROGRAM_MANAGER', 'PROGRAM_DIRECTOR')) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  EXECUTE 'UPDATE public.projects SET program_id = NULL, updated_at = now() '
       || 'WHERE id = $1 AND program_id = $2'
    USING p_project, p_program;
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

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT EXECUTE ON FUNCTION public.program_steering_escalate(uuid, jsonb, text)
      TO pmis_definer;
    GRANT EXECUTE ON FUNCTION public.program_project_unlink(uuid, uuid, text)
      TO pmis_definer;
  END IF;
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('programs_steering_scope_applied', 'workflow', NULL,
      jsonb_build_object('migration', 999760, 'scope_type', 'program'),
      'Programs part 2 steering scope (migration 999760).');
  END IF;
END $$;
