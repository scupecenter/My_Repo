-- Wave 0 CORE-02: 202612282201 guarded registration with
-- to_regprocedure('public.alert_rules_run()') / ('public.notif_policy_tick()'),
-- which return NULL for functions with default arguments, so engine_step
-- stayed empty and both jobs silently did nothing. Register the step
-- adapters unconditionally (they exist since 202612282201) and make
-- engine_steps_run raise for an engine with no active step.
SELECT set_config('app.region_ids', '*', true);
CREATE OR REPLACE FUNCTION public.engine_steps_run(p_engine text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s record;
  payload jsonb := coalesce(p_payload, '{}'::jsonb);
  ran integer := 0;
BEGIN
  PERFORM public.definer_door_guard('user', 'engine_steps_run');
  FOR s IN SELECT ns.nspname AS schema_name, proc.proname AS fn_name
             FROM public.engine_step step
             JOIN pg_proc proc ON proc.oid = step.fn::oid
             JOIN pg_namespace ns ON ns.oid = proc.pronamespace
            WHERE step.engine = p_engine AND step.is_active
            ORDER BY step.ord, step.step_key LOOP
    EXECUTE format('SELECT %I.%I($1)', s.schema_name, s.fn_name) INTO payload USING payload;
    ran := ran + 1;
  END LOOP;
  IF ran = 0 THEN
    RAISE EXCEPTION 'engine % has no active step registered', p_engine
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN payload;
END $$;
DO $$
BEGIN
  PERFORM public.engine_step_upsert('alert_rules', 'core',
    'public.alert_rules_step(jsonb)'::regprocedure, 10, true);
  PERFORM public.engine_step_upsert('notif_policy', 'core',
    'public.notif_policy_step(jsonb)'::regprocedure, 10, true);
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.engine_steps_run(text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.engine_step WHERE is_active;
  IF n <> 2 THEN
    RAISE EXCEPTION 'CORE-02 self-check: engine_step active rows = %, expected 2', n;
  END IF;
END $$;
