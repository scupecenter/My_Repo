-- 202612312404_core15_caller_kinds
-- Mirror: db/sql/202612312404_core15_caller_kinds.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- CORE-15: arc19_caller_check used to return at once when session_user
-- held any sham_*/pmis_* role, which the application role always does, so
-- the check refused nobody. Every wrapped function now has a declared
-- caller kind, set from the route that uses it:
--   admin  - Settings admin doors: signed context AND System Admin actor
--            (dsr_transition as a normal signed-in user is refused).
--   job    - worker/scheduler doors: signed job context, or a System
--            Admin actor for the manual Settings dispatch.
--   signed - producer/pre-login doors: signed context, or the producer
--            app session those routes run on by design (9998 tier).
-- The seeding/migration session still passes. PUBLIC execute is revoked
-- on every SECURITY DEFINER function except RLS helpers, which keep an
-- explicit app-role grant instead of PUBLIC.
CREATE TABLE IF NOT EXISTS public.definer_caller_kinds (
  function_name text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('admin','signed','job')),
  route text NOT NULL DEFAULT '');
ALTER TABLE public.definer_caller_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.definer_caller_kinds FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='definer_caller_kinds' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.definer_caller_kinds FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.definer_caller_kinds FROM PUBLIC;
DO $$ DECLARE role_name text; BEGIN
  FOREACH role_name IN ARRAY ARRAY['sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner','sham_app','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('GRANT SELECT ON public.definer_caller_kinds TO %I', role_name);
    END IF;
  END LOOP;
END $$;

-- Classify every arc19-wrapped function by the route family that uses it.
INSERT INTO public.definer_caller_kinds(function_name,kind,route)
SELECT DISTINCT p.proname,
  CASE
    WHEN p.proname IN ('dsr_transition','dsr_create','siem_cursor_replay','siem_token_save',
                       'partition_maintain','plc_governance_dispatch')
      OR p.proname LIKE 'admin\_%' OR p.proname LIKE 'dsr\_%'
      OR p.proname LIKE '%\_admin\_%' OR p.proname LIKE 'settings\_%'
      THEN 'admin'
    WHEN p.proname IN ('siem_cursor_advance','retention_run_record','worker_heartbeat',
                       'worker_stale_check','worker_takeover_claim','siem_lag_alert')
      OR p.proname LIKE '%\_sweep' OR p.proname LIKE '%\_dispatch'
      OR p.proname LIKE '%\_maintain' OR p.proname LIKE '%\_job\_%'
      OR p.proname LIKE 'job\_%' OR p.proname LIKE '%\_tick'
      THEN 'job'
    ELSE 'signed'
  END,
  CASE
    WHEN p.proname LIKE 'dsr\_%' THEN 'Settings > Privacy requests'
    WHEN p.proname LIKE 'siem\_%' THEN 'Settings > Security > SIEM export'
    WHEN p.proname LIKE 'admin\_%' THEN 'Settings admin doors'
    ELSE 'producer/pre-login or worker route'
  END
FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace AND ns.nspname='public'
WHERE p.prosrc LIKE '%arc19_caller_check%'
ON CONFLICT (function_name) DO UPDATE SET kind=EXCLUDED.kind,route=EXCLUDED.route;

-- Explicit kinds for the named doors, whatever the pattern said.
INSERT INTO public.definer_caller_kinds(function_name,kind,route) VALUES
  ('dsr_transition','admin','Settings > Privacy requests'),
  ('siem_cursor_advance','job','worker SIEM drain'),
  ('retention_run_record','job','retention job'),
  ('worker_heartbeat','job','worker/API heartbeat tick'),
  ('plc_governance_dispatch','job','worker governance dispatch / Settings manual dispatch'),
  ('partition_maintain','admin','Settings > System health')
ON CONFLICT (function_name) DO UPDATE SET kind=EXCLUDED.kind,route=EXCLUDED.route;

CREATE OR REPLACE FUNCTION public.arc19_caller_check(p_name text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $check$
DECLARE
  v_kind text;
  v_actor uuid := public.app_actor();
  v_job text := coalesce(public.app_ctx_get('job_name'), '');
  v_admin boolean := v_actor IS NOT NULL
    AND to_regprocedure('public.app_user_is_system_admin(uuid)') IS NOT NULL
    AND public.app_user_is_system_admin(v_actor);
BEGIN
  -- Seeding / migration session: no actor exists yet by design.
  IF public.app_is_seeding() THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=session_user AND rolsuper) THEN RETURN; END IF;
  SELECT kind INTO v_kind FROM public.definer_caller_kinds WHERE function_name=p_name;
  v_kind := coalesce(v_kind, 'signed');
  IF v_kind = 'admin' THEN
    IF v_admin THEN RETURN; END IF;
    RAISE EXCEPTION '%: System Admin caller required', p_name USING ERRCODE='insufficient_privilege';
  ELSIF v_kind = 'job' THEN
    IF v_job <> '' OR v_admin THEN RETURN; END IF;
    RAISE EXCEPTION '%: signed job caller required', p_name USING ERRCODE='insufficient_privilege';
  ELSE
    -- signed producer tier: signed context, legacy context, job context,
    -- or the producer app session pre-login routes run on.
    IF public.app_ctx() IS NOT NULL OR public.app_ctx_legacy() OR v_job <> '' THEN RETURN; END IF;
    IF session_user IN ('sham_app','pmis_app') THEN RETURN; END IF;
    RAISE EXCEPTION '%: app caller required', p_name USING ERRCODE='insufficient_privilege';
  END IF;
END $check$;
REVOKE ALL ON FUNCTION public.arc19_caller_check(text) FROM PUBLIC;
DO $$ DECLARE role_name text; BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname ~ '^(sham|pmis)_' LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.arc19_caller_check(text) TO %I', role_name);
  END LOOP;
END $$;

-- REVOKE EXECUTE FROM PUBLIC on definer functions, except RLS helpers
-- (app_*/rls_* policy helpers), which get an explicit app-role grant.
DO $$ DECLARE f record; role_name text; BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace AND ns.nspname='public'
     WHERE p.prosecdef AND p.prokind IN ('f','p')
       AND has_function_privilege('public', p.oid, 'EXECUTE')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
    IF f.proname LIKE 'app\_%' OR f.proname LIKE 'rls\_%' OR f.proname LIKE '%\_rls\_%' THEN
      FOREACH role_name IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f.sig, role_name);
        END IF;
      END LOOP;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.definer_public_execute_count()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT count(*)::integer FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid=p.pronamespace AND ns.nspname='public'
   WHERE p.prosecdef AND p.prokind IN ('f','p')
     AND has_function_privilege('public', p.oid, 'EXECUTE') $$;
CREATE OR REPLACE FUNCTION public.definer_caller_kind_missing()
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT DISTINCT p.proname FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid=p.pronamespace AND ns.nspname='public'
   WHERE p.prosrc LIKE '%arc19_caller_check%'
     AND NOT EXISTS (SELECT 1 FROM public.definer_caller_kinds k WHERE k.function_name=p.proname)
   ORDER BY 1 $$;
DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['definer_public_execute_count()','definer_caller_kind_missing()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

DO $$ DECLARE n int; missing int; BEGIN
  SELECT public.definer_public_execute_count() INTO n;
  IF n <> 0 THEN RAISE EXCEPTION 'CORE-15: % definer function(s) still PUBLIC-executable', n; END IF;
  SELECT count(*) INTO missing FROM public.definer_caller_kind_missing();
  IF missing <> 0 THEN RAISE EXCEPTION 'CORE-15: % wrapped function(s) without a declared caller kind', missing; END IF;
END $$;
