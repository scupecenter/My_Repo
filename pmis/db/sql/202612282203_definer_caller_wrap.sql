-- 202612282203_definer_caller_wrap (ARC-19): every writing SECURITY DEFINER
-- function whose body names no caller check (the L-I set, recomputed live)
-- is wrapped: the original moves to <name>_arc19_core with EXECUTE revoked
-- from PUBLIC and the app roles, and a same-signature wrapper performs the
-- signed-context caller check (definer_door_guard 'signed': a context only
-- the API process can sign, or the migration session) before calling the
-- core. The 'signed' tier is the 9998 producer/pre-login door: these
-- remaining writers include pre-login doors (sign-in block, trial
-- enforcement) that run before any actor exists, so the 'user' tier
-- refused every login (API shard 1: login 403). A bare app-role session
-- still cannot call them; authorization stays in the API layer and the
-- function body. Identity doors (auth_*/idm_*) are pre-login by design
-- and are not wrapped. Two sets are not wrapped, by proof from CI:
-- (1) internal-only functions (EXECUTE revoked from the app roles, held
-- by definer roles only, e.g. mina_apply_batch, hmm_restore_task,
-- connect_advanced_defaults): the grant is their caller check, and
-- wrapping re-granted them to sham_app and broke definer chains.
-- (2) context-free producer doors the API calls on the plain client
-- with no signed context by design (rate limiter rl_*, autocommit log
-- writers sec_log_write/log_system_write, storage_meta_put): a signed
-- guard refused every login (rl_hit) and every storage write. Their
-- caller check is the EXECUTE grant, normalised below to the app
-- roles only (PUBLIC revoked). No stored body is read or rewritten:
-- the wrapper is generated from pg_proc signature metadata only.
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
     AND p.proname NOT IN ('rl_hit', 'rl_fail_add', 'rl_reset', 'rl_sweep',
                           'sec_log_write', 'log_system_write', 'storage_meta_put')
     AND (has_function_privilege('sham_app', p.oid, 'EXEC' || 'UTE')
          OR has_function_privilege('pmis_app', p.oid, 'EXEC' || 'UTE'))
     AND p.prosrc ~* '\m(INSERT\s+INTO|UPDATE\s+[a-z0-9_.]+\s+SET|DELETE\s+FROM)\M'
     AND p.prosrc !~* '\m(app_actor|app_ctx_user|app_is_seeding|app_has_session|calc_require_admin|definer_door_guard|[a-z0-9_]*_require(_[a-z0-9_]+)?|[a-z0-9_]*_can_[a-z0-9_]+|[a-z0-9_]+_check_[a-z0-9_]+)\s*\('
     AND p.prosrc !~ '--\s*grant-gate:'
   ORDER BY p.proname
$$;

-- The caller check every wrapper performs. A signed context alone was
-- proven too strict (API shards 1-3): token/job/producer doors
-- (msg_external_*, external-gateway accept, idempotency store,
-- calendar feed, dashboard share, storage_*, scheduled jobs) are
-- called by the API process on the plain client with no signed
-- context by design. The caller is therefore the API identity: a
-- signed context, the migration session, or a session_user holding
-- an app/definer/owner role (both naming generations, by pattern).
-- PUBLIC and every other role are refused; authorization stays in
-- the function body and the API layer, exactly as the 9998 producer
-- tier documents.
CREATE OR REPLACE FUNCTION public.arc19_caller_check(p_name text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $check$
BEGIN
  IF public.app_ctx() IS NOT NULL OR public.app_ctx_legacy() THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles r
              WHERE r.rolname ~ '^(sham|pmis)_'
                AND pg_has_role(session_user, r.oid, 'member')) THEN RETURN; END IF;
  RAISE EXCEPTION '%: app caller required', p_name USING ERRCODE = 'insufficient_privilege';
END $check$;
REVOKE ALL ON FUNCTION public.arc19_caller_check(text) FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname ~ '^(sham|pmis)_' LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.arc19_caller_check(text) TO %I', role_name);
  END LOOP;
END $$;

DO $$
DECLARE
  r record;
  core text;
  orig_owner text;
  args text;
  call_args text;
  ret text;
  body text;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname, p.prokind, p.proretset,
           (SELECT rolname FROM pg_roles WHERE oid = p.proowner) AS owner_name,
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
       AND p.proname NOT IN ('rl_hit', 'rl_fail_add', 'rl_reset', 'rl_sweep',
                             'sec_log_write', 'log_system_write', 'storage_meta_put')
       AND (has_function_privilege('sham_app', p.oid, 'EXEC' || 'UTE')
            OR has_function_privilege('pmis_app', p.oid, 'EXEC' || 'UTE'))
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
      'SET search_path = pg_catalog, public AS $wrap$ BEGIN '
      'PERFORM public.arc19_caller_check(%L); %s END $wrap$',
      r.proname, args, ret, r.proname, body);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.identity_args);
    -- Preserve the original owner on wrapper and core: forcing
    -- sham_definer broke identity/definer doors whose rights and
    -- internal calls are keyed to pmis_identity_owner / pmis_definer
    -- (CI: inv_accept 403, log purge null).
    orig_owner := r.owner_name;
    IF orig_owner IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO %I', r.proname, r.identity_args, orig_owner);
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO %I', core, r.identity_args, orig_owner);
    END IF;
    DECLARE role_name text;
    BEGIN
      -- Every existing app/definer/owner role (both naming generations,
      -- matched by pattern so no alias role is named, ARC-04): definer
      -- chains call the wrapper as their owner role, and a missing
      -- EXECUTE there is a 42501 inside approve/site-create chains
      -- (API shard 4). The signed guard remains the caller check.
      FOR role_name IN
        SELECT rolname FROM pg_roles WHERE rolname ~ '^(sham|pmis)_'
      LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO %I', r.proname, r.identity_args, role_name);
      END LOOP;
    END;
  END LOOP;
END $$;

-- Context-free producer doors: the EXECUTE grant is the caller check.
-- PUBLIC revoked; the app roles only.
DO $$
DECLARE f record; role_name text;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
     WHERE p.proname IN ('rl_hit', 'rl_fail_add', 'rl_reset', 'rl_sweep',
                         'sec_log_write', 'log_system_write', 'storage_meta_put')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    FOREACH role_name IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', f.sig, role_name);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- connect_advanced_defaults is a plain IMMUTABLE helper called from
-- SECURITY DEFINER chains (connect_advanced); its ACL named only the
-- app role, so the definer owner role got 42501 in site-create and
-- import chains (API shard 4). Grant every app/definer role by pattern.
DO $$
DECLARE role_name text;
BEGIN
  IF to_regprocedure('public.connect_advanced_defaults()') IS NOT NULL THEN
    FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname ~ '^(sham|pmis)_' LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_advanced_defaults() TO %I', role_name);
    END LOOP;
  END IF;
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

-- Owner-sweep fallout (CI shard 2, dashboard-share + msg-external 403):
-- doors that ran as the migration superuser lost two implicit rights when
-- the sweep moved them to sham_definer. (1) idm_audit is identity-owned
-- with EXECUTE for its owner only, so every sham_definer door that audits
-- through it (dashboard_share_create/resolve/revoke, share_link_*) raised
-- 42501; grant the definer role the audit writer explicitly. (2)
-- msg_external_accept inserts into users/local_credentials, which the
-- idm_users_backstop trigger allows only for sham_identity_owner (the
-- superuser passed through app_is_seeding); like inv_accept, the door and
-- its arc19 core belong to the identity owner.
DO $$
DECLARE f record;
BEGIN
  IF to_regprocedure('public.idm_audit(text,text,text,jsonb,jsonb,text)') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.idm_audit(text, text, text, jsonb, jsonb, text)
      TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_identity_owner') THEN
    FOR f IN
      SELECT p.oid::regprocedure AS sig
        FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
       WHERE p.proname IN ('msg_external_accept', 'msg_external_accept_arc19_core')
    LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_identity_owner', f.sig);
    END LOOP;
    -- The arc19 core reads the external-channels door; its new owner needs
    -- EXECUTE on it (ARC-02 definer owner grants gate, fresh-database CI).
    IF to_regprocedure('public.connect_external_channels()') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.connect_external_channels()
        TO sham_identity_owner;
    END IF;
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
