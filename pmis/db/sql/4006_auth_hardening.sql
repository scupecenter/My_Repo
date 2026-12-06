-- 4006_auth_hardening: session and sign-in hardening.
--
-- 1. Session defaults: idle 8 h -> 1 h, absolute 12 h -> 8 h in ops_limits_catalogue(). The keys,
--    ranges and Settings > Security > Limits screen are unchanged, and a value a System Admin has
--    explicitly saved stays in force; only the defaults move.
-- 2. auth_local_result(p_user, p_success) gains a caller check: the verified session context
--    (app_ctx_user(), migration 0069) must name p_user. Both real callers already run in a signed
--    context naming that user (the sign-in transaction and the signed-in request), so nothing
--    legitimate changes; a caller naming somebody else can no longer clear or trip their lockout.
-- 3. auth_session_rotate(): the one door that replaces a live session's token_hash/csrf_token
--    (step-up and password change rotate the cookie). It checks the verified context owns the
--    session; pmis_app keeps no UPDATE on those columns.
--
-- ops_limits_catalogue() and auth_local_result() are accumulating functions (many migrations patch
-- or redefine them), so both are patched in place from their live definitions, never rebuilt from
-- an old copy. Idempotent: a second run finds the new text and changes nothing.
-- Mirror: db/sql/4006_auth_hardening.sql (kept identical to
-- prisma/migrations/4006_auth_hardening/migration.sql).

DO $$
DECLARE
  d text;
  n text;
BEGIN
  -- 1. Catalogue defaults (only the two session rows; every other row is left byte-identical).
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  n := regexp_replace(d, '(''session\.idle_hours''[^)]*''default'',\s*)8(\s*,\s*''min'')', '\11\2');
  n := regexp_replace(n, '(''session\.absolute_hours''[^)]*''default'',\s*)12(\s*,\s*''min'')', '\18\2');
  IF n = d AND position('''session.idle_hours''' IN d) > 0
     AND d !~ '''session\.idle_hours''[^)]*''default'',\s*1\s*,\s*''min''' THEN
    RAISE EXCEPTION 'ops_limits_catalogue(): session defaults not found in the expected shape';
  END IF;
  IF n <> d THEN EXECUTE n; END IF;

  -- The absolute>=idle guard in admin_set_ops_limits() compares against the defaults when a key is
  -- left out; keep those fallbacks in step when they are present in that shape.
  SELECT pg_get_functiondef('public.admin_set_ops_limits(jsonb,text,integer)'::regprocedure) INTO d;
  n := replace(d, 'coalesce((clean ->> ''session.absolute_hours'')::int, 12)', 'coalesce((clean ->> ''session.absolute_hours'')::int, 8)');
  n := replace(n, 'coalesce((clean ->> ''session.idle_hours'')::int, 8)', 'coalesce((clean ->> ''session.idle_hours'')::int, 1)');
  IF n <> d THEN EXECUTE n; END IF;

  -- 2. Caller check at the head of auth_local_result(), preserving the live body (lockout numbers
  --    included) exactly as it stands.
  SELECT pg_get_functiondef('public.auth_local_result(uuid,boolean)'::regprocedure) INTO d;
  IF position('only your own sign-in result' IN d) = 0 THEN
    n := regexp_replace(d, '(\$function\$\s*(DECLARE[^$]*?)?BEGIN\s*)',
      '\1IF public.app_ctx_user() IS DISTINCT FROM p_user THEN '
      || 'RAISE EXCEPTION ''only your own sign-in result'' USING ERRCODE = ''insufficient_privilege''; END IF; ');
    IF n = d THEN RAISE EXCEPTION 'auth_local_result(): body start not found in the expected shape'; END IF;
    EXECUTE n;
  END IF;
END $$;

-- 3. Session token rotation (step-up, password change).
CREATE OR REPLACE FUNCTION auth_session_rotate(p_session uuid, p_token_hash text, p_csrf text, p_stepup boolean)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_user uuid; v_stepup timestamptz;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_csrf IS NULL OR length(p_csrf) < 32 THEN
    RAISE EXCEPTION 'invalid session token' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT user_id INTO v_user FROM public.user_sessions
   WHERE id = p_session AND revoked_at IS NULL AND expires_at > now();
  IF v_user IS NULL OR public.app_ctx_user() IS DISTINCT FROM v_user THEN
    RAISE EXCEPTION 'only your own session' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.user_sessions
     SET token_hash = p_token_hash,
         csrf_token = p_csrf,
         stepup_at = CASE WHEN p_stepup THEN now() ELSE stepup_at END,
         last_activity_at = now()
   WHERE id = p_session AND revoked_at IS NULL
  RETURNING stepup_at INTO v_stepup;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only your own session' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN v_stepup;
END $$;

DO $$
BEGIN
  ALTER FUNCTION auth_session_rotate(uuid,text,text,boolean) OWNER TO pmis_identity_owner;
  REVOKE ALL ON FUNCTION auth_session_rotate(uuid,text,text,boolean) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION auth_session_rotate(uuid,text,text,boolean) TO pmis_app;
  END IF;
END $$;
