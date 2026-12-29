-- 202612282203_definer_caller_wrap (ARC-19): every writing SECURITY DEFINER
-- function whose body names no caller check (the L-I set, recomputed live)
-- is wrapped: the original moves to <name>_arc19_core with EXECUTE revoked
-- from PUBLIC and the app roles, and a same-signature wrapper performs the
-- signed-context caller check (definer_door_guard 'signed': a context only
-- the API process can sign, or the migration session) before calling the
-- core. The 'signed' tier is the 9998 producer/pre-login door: these
-- remaining writers include pre-login and internal-producer doors (sign-in
-- block, trial enforcement) that run before any actor exists, so the
-- 'user' tier refused every login (API shard 1: login 403). A bare
-- app-role session still cannot call them; authorization stays in the
-- API layer and the function body. Identity doors (auth_*/idm_*) are pre-login by design
-- and are not wrapped. No stored body is read or rewritten: the wrapper is
-- generated from pg_proc signature metadata only.
-- Mirror: db/sql/202612282203_definer_caller_wrap.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.definer_caller_check_missing()
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.proname
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
   WHERE p.prosecdef AND p.prokind IN ('f', 'p')
     AND p.prorettype <> 'trigger'::regtype
     AND p.proname !~ '_(arc19_core)$'
     AND p.proname !~ '^(auth_|idm_)'
     AND p.prosrc ~* '\m(INSERT\s+INTO|UPDATE\s+[a-z0-9_.]+\s+SET|DELETE\s+FROM)\M'
     AND p.prosrc !~* '\m(app_actor|app_ctx_user|app_is_seeding|app_has_session|calc_require_admin|definer_door_guard|[a-z0-9_]*_require(_[a-z0-9_]+)?|[a-z0-9_]*_can_[a-z0-9_]+|[a-z0-9_]+_check_[a-z0-9_]+)\s*\('
     AND p.prosrc !~ '--\s*grant-gate:'
   ORDER BY p.proname
$$;

DO $$
DECLARE
  r record;
  core text;
  args text;
  call_args text;
  ret text;
  body text;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname, p.prokind, p.proretset,
           pg_get_function_identity_arguments(p.oid) AS identity_args,
           CASE WHEN p.proargmodes && ARRAY['o', 't']::"char"[]
                THEN pg_get_function_identity_arguments(p.oid)
                ELSE pg_get_function_arguments(p.oid) END AS full_args,
           pg_get_function_result(p.oid) AS result,
           (SELECT string_agg(quote_ident(a.name), ', ' ORDER BY a.ord)
              FROM unnest(p.proargnames) WITH ORDINALITY AS a(name, ord)
             WHERE coalesce(p.proargmodes[a.ord], 'i') IN ('i', 'b', 'v')) AS arg_names,
           p.pronargs::integer AS nargs
      FROM pg_proc p
      JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
     WHERE p.prosecdef AND p.prokind IN ('f', 'p')
       AND p.prorettype <> 'trigger'::regtype
       AND p.proname !~ '_(arc19_core)$'
       AND p.proname !~ '^(auth_|idm_)'
       AND p.prosrc ~* '\m(INSERT\s+INTO|UPDATE\s+[a-z0-9_.]+\s+SET|DELETE\s+FROM)\M'
       AND p.prosrc !~* '\m(app_actor|app_ctx_user|app_is_seeding|app_has_session|calc_require_admin|definer_door_guard|[a-z0-9_]*_require(_[a-z0-9_]+)?|[a-z0-9_]*_can_[a-z0-9_]+|[a-z0-9_]+_check_[a-z0-9_]+)\s*\('
       AND p.prosrc !~ '--\s*grant-gate:'
       AND NOT EXISTS (SELECT 1 FROM pg_proc c
                        JOIN pg_namespace cn ON cn.oid = c.pronamespace AND cn.nspname = 'public'
                       WHERE c.proname = p.proname || '_arc19_core')
     ORDER BY p.proname
  LOOP
    core := r.proname || '_arc19_core';
    -- Unnamed arguments get positional names in the wrapper signature.
    IF r.nargs > 0 AND r.arg_names IS NULL THEN
      SELECT string_agg('p' || i, ', ') INTO call_args FROM generate_series(1, r.nargs) i;
      args := regexp_replace(r.identity_args, '(^|, )([a-z][a-z0-9_]* )', '\1', 'g');
      SELECT string_agg('p' || i || ' ' || t, ', ') INTO args
        FROM generate_series(1, r.nargs) WITH ORDINALITY AS g(i, ord)
        JOIN unnest(string_to_array(args, ', ')) WITH ORDINALITY AS u(t, ord) ON u.ord = g.ord;
    ELSE
      args := r.full_args;
      call_args := coalesce(r.arg_names, '');
    END IF;
    ret := r.result;
    IF ret = 'void' THEN
      body := format('PERFORM public.%I(%s); RETURN;', core, call_args);
    ELSIF r.proretset THEN
      body := format('RETURN QUERY SELECT * FROM public.%I(%s); RETURN;', core, call_args);
    ELSE
      body := format('RETURN public.%I(%s);', core, call_args);
    END IF;
    EXECUTE format('ALTER FUNCTION public.%I(%s) RENAME TO %I',
                   r.proname, r.identity_args, core);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, sham_app, pmis_app',
                   core, r.identity_args);
    EXECUTE format(
      'CREATE FUNCTION public.%I(%s) RETURNS %s LANGUAGE plpgsql SECURITY DEFINER '
      'SET search_path = pg_catalog, public, pg_temp AS $wrap$ BEGIN '
      'PERFORM public.definer_door_guard(''signed'', %L); %s END $wrap$',
      r.proname, args, ret, r.proname, body);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.identity_args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.identity_args);
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', core, r.identity_args);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.identity_args);
    END IF;
  END LOOP;
END $$;

-- Functions created by 202612282201-2203 after the 99999993 owner sweep are
-- owned by the migration (superuser) role; re-run the sweep so none of them
-- stays superuser-owned (ARC-19), exactly as app_grants.sql re-runs it.
DO $$
BEGIN
  IF to_regprocedure('public.definer_owner_sweep()') IS NOT NULL THEN
    PERFORM public.definer_owner_sweep();
  END IF;
END $$;

-- Self-check: no writing definer reachable by the app role lacks a check.
DO $$
DECLARE missing integer; super_owned integer;
BEGIN
  SELECT count(*) INTO missing FROM public.definer_caller_check_missing();
  IF missing <> 0 THEN
    RAISE EXCEPTION '202612282203: % writing definer(s) still without a caller check', missing;
  END IF;
  SELECT public.definer_superuser_owned_count() INTO super_owned;
  IF super_owned <> 0 THEN
    RAISE EXCEPTION '202612282203: % superuser-owned definer(s) still executable by sham_app', super_owned;
  END IF;
END $$;
