-- 202612311853_dom18_switches_ticks_ci (DOM-18): the specialist surfaces
-- switch now gates the ai48/plc15/plc22/plc28 ticks themselves (before,
-- specialist_tick_allowed had no caller in the DB or jobs and the ticks
-- ran while the switch was off). Each tick returns skipped with no
-- event written while system.specialist_surfaces is off. The EVM,
-- register-fold and specialist cards gain real switches through
-- PUT /settings/engine/value (web), register.fold folds closed records
-- in Register.tsx, and the three checks run in CI. Activation:
-- Settings > Dashboard. Mirror: db/sql byte-identical.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.specialist_tick_allowed(p_surface text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'system.specialist_surfaces';
  IF NOT coalesce((v ->> 'enabled')::boolean, false) THEN RETURN false; END IF;
  IF v ? 'surfaces' AND jsonb_typeof(v -> 'surfaces') = 'array'
     AND jsonb_array_length(v -> 'surfaces') > 0
     AND NOT (v -> 'surfaces' @> to_jsonb(p_surface)) THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;

DO $$
DECLARE fn text; surface text; def text; pos int;
BEGIN
  FOREACH fn IN ARRAY ARRAY['ai48_trigger_tick','plc15_trigger_tick','plc22_trigger_tick','plc28_trigger_tick'] LOOP
    surface := split_part(fn, '_', 1);
    IF to_regprocedure('public.' || fn || '()') IS NULL THEN CONTINUE; END IF;
    def := pg_get_functiondef(('public.' || fn || '()')::regprocedure);
    IF position('specialist_tick_allowed' in def) > 0 THEN CONTINUE; END IF;
    pos := position(E'\nBEGIN\n' in def);
    IF pos = 0 THEN
      RAISE EXCEPTION 'DOM-18: no BEGIN anchor in %', fn;
    END IF;
    def := substr(def, 1, pos + 6)
      || E'\n  IF NOT public.specialist_tick_allowed(''' || surface || ''') THEN\n'
      || E'    RETURN jsonb_build_object(''skipped'', true, ''surface'', ''' || surface
      || E''', ''reason'', ''specialist_surfaces_off''); END IF;'
      || substr(def, pos + 7);
    EXECUTE def;
  END LOOP;
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['specialist_tick_allowed(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer','pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- DOM-18 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['specialist_tick_allowed'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['specialist_tick_allowed'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
