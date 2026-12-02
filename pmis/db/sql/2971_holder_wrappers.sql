-- 2971_holder_wrappers: the holder wrappers over one pair (ENG-22; contract 0.15.2971).
-- Mirror: db/sql/2971_holder_wrappers.sql (kept identical to prisma/migrations/2971_holder_wrappers/migration.sql).
--
-- Additive: two functions (holder_has, holder_eligible_is) and the six has_holder / is_eligible wrappers (wf, reg, qc_snag) redefined with the same names, arguments and results.
-- Switch workflow.holder_engine (2970) OFF (default): each wrapper runs the exact body it had before. ON: it calls the one pair. The one pair reads the same
-- functions the wrappers always read (wf_eligible, reg_eligible, qc_snag_actors), so it gives the same answer; nothing is widened. Owner and grants of the
-- wrappers are kept (CREATE OR REPLACE). No new table, column, policy, role or permission key.

CREATE OR REPLACE FUNCTION holder_has(p_scope text, p_id uuid, p_kind text, p_user uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_scope = 'task' THEN
    RETURN EXISTS (SELECT 1 FROM public.wf_eligible(p_id, p_kind) e WHERE p_user IS NULL OR e.user_id = p_user);
  ELSIF p_scope = 'register' THEN
    RETURN EXISTS (SELECT 1 FROM public.reg_eligible(p_id, p_kind) e WHERE p_user IS NULL OR e.user_id = p_user);
  ELSIF p_scope = 'snag' THEN
    RETURN EXISTS (SELECT 1 FROM public.qc_snag_actors(p_id, p_kind) e WHERE p_user IS NULL OR e.user_id = p_user);
  END IF;
  RAISE EXCEPTION 'unknown holder scope %', p_scope USING ERRCODE = 'invalid_parameter_value';
END $$;

CREATE OR REPLACE FUNCTION holder_eligible_is(p_scope text, p_id uuid, p_kind text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_user IS NOT NULL AND public.holder_has(p_scope, p_id, p_kind, p_user)
$$;

CREATE OR REPLACE FUNCTION wf_has_holder(p_task uuid, p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (public.holder_engine_cfg() ->> 'shared') = 'true' THEN public.holder_has('task', p_task, p_kind)
              ELSE EXISTS (SELECT 1 FROM public.wf_eligible(p_task, p_kind)) END
$$;

CREATE OR REPLACE FUNCTION wf_is_eligible(p_task uuid, p_kind text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (public.holder_engine_cfg() ->> 'shared') = 'true' THEN public.holder_eligible_is('task', p_task, p_kind, p_user)
              ELSE EXISTS (SELECT 1 FROM public.wf_eligible(p_task, p_kind) e WHERE e.user_id = p_user) END
$$;

CREATE OR REPLACE FUNCTION reg_has_holder(p_record uuid, p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (public.holder_engine_cfg() ->> 'shared') = 'true' THEN public.holder_has('register', p_record, p_kind)
              ELSE EXISTS (SELECT 1 FROM public.reg_eligible(p_record, p_kind)) END
$$;

CREATE OR REPLACE FUNCTION reg_is_eligible(p_record uuid, p_kind text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (public.holder_engine_cfg() ->> 'shared') = 'true' THEN public.holder_eligible_is('register', p_record, p_kind, p_user)
              ELSE EXISTS (SELECT 1 FROM public.reg_eligible(p_record, p_kind) e WHERE e.user_id = p_user) END
$$;

CREATE OR REPLACE FUNCTION qc_snag_has_holder(p_snag uuid, p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (public.holder_engine_cfg() ->> 'shared') = 'true' THEN public.holder_has('snag', p_snag, p_kind)
              ELSE EXISTS (SELECT 1 FROM public.qc_snag_actors(p_snag, p_kind)) END
$$;

CREATE OR REPLACE FUNCTION qc_snag_is_eligible(p_snag uuid, p_kind text, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (public.holder_engine_cfg() ->> 'shared') = 'true' THEN public.holder_eligible_is('snag', p_snag, p_kind, p_user)
              ELSE EXISTS (SELECT 1 FROM public.qc_snag_actors(p_snag, p_kind) e WHERE e.user_id = p_user) END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['holder_has(text,uuid,text,uuid)', 'holder_eligible_is(text,uuid,text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION holder_has(text, uuid, text, uuid) FROM pmis_app;
    REVOKE ALL ON FUNCTION holder_eligible_is(text, uuid, text, uuid) FROM pmis_app;
  END IF;
END $$;
