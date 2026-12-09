-- 1147_training_assignment_check: G-8 follow-up. Handing a task to a person without valid training shows a warning first; a full block is a Settings switch, OFF by default.
-- Mirror: db/sql/1147_training_assignment_check.sql (kept identical).
-- Additive. No permission or eligibility rule changes: rsn_eligible_users and ops_reassign_tasks are untouched. The check is a read the API asks before it calls them.
--   1. Setting training.assignment: warn (default true), block (default false), required_types (default Induction; list codes of TrainingType).
--   2. training_gaps(user): the required types for which the person has no valid record. Valid means a current, approved Training & Competency record of that
--      type whose expiry date is empty or not before today. Empty when the register is switched off or no type is required.
-- Rollout (decRC-1): applies to the lead decision "reassign a task" (single task, site or person scope). Not applied: the automatic first holder of a task
-- (workflow engine), the Matrix, and site or region assignments. Named follow-up for those paths, to be built after the warning has been in use.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('training.assignment', '{"warn": true, "block": false, "required_types": ["Induction"]}'::jsonb,
        'G-8: reassigning a task to a person without valid training (required_types are TrainingType codes). warn shows a warning first; block refuses it. block is OFF by default.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION training_assignment_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Door rule (pure reader): a signed-in person, or a signed background job (no person, via job, with a job name). Anyone else is refused.
  IF public.app_actor() IS NULL AND NOT (public.app_ctx_user() IS NULL AND coalesce(public.app_ctx_via(), '') = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'training_assignment_settings: a signed-in user or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object(
      'warn', coalesce(CASE WHEN jsonb_typeof(s.value -> 'warn') = 'boolean' THEN (s.value ->> 'warn')::boolean END, true),
      'block', coalesce(CASE WHEN jsonb_typeof(s.value -> 'block') = 'boolean' THEN (s.value ->> 'block')::boolean END, false),
      'required_types', CASE WHEN jsonb_typeof(s.value -> 'required_types') = 'array' THEN s.value -> 'required_types' ELSE '[]'::jsonb END)
    FROM (SELECT (SELECT value FROM public.settings WHERE key = 'training.assignment') AS value) s);
END
$$;

CREATE OR REPLACE FUNCTION training_gaps(p_user uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.training_assignment_settings(); t text; gaps text[] := ARRAY[]::text[];
BEGIN
  -- Door rule (pure reader): a signed-in person, or a signed background job (no person, via job, with a job name). Anyone else is refused.
  IF public.app_actor() IS NULL AND NOT (public.app_ctx_user() IS NULL AND coalesce(public.app_ctx_via(), '') = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'training_gaps: a signed-in user or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'training_records' AND d.enabled) THEN RETURN gaps; END IF;
  FOR t IN SELECT x FROM jsonb_array_elements_text(c -> 'required_types') x WHERE x ~ '^[A-Za-z][A-Za-z0-9_]{0,40}$' LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'training_records' AND r.is_current AND r.state = 'approved'
        AND r.data ->> 'person' = p_user::text AND r.data ->> 'training_type' = t
        AND (coalesce(r.data ->> 'expiry_date', '') !~ '^\d{4}-\d{2}-\d{2}$' OR (r.data ->> 'expiry_date')::date >= public.cal_today())
    ) THEN gaps := gaps || t; END IF;
  END LOOP;
  RETURN gaps;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['training_assignment_settings()', 'training_gaps(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON settings, register_definitions, register_records TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION training_assignment_settings() TO pmis_app;
    GRANT EXECUTE ON FUNCTION training_gaps(uuid) TO pmis_app;
  END IF;
END $$;
