-- 9133_login_2fa_limit: the second-factor code check gets its own per-account limit (L-1 of the security review, Package B).
-- Mirror: db/sql/9133_login_2fa_limit.sql (kept identical to prisma/migrations/9133_login_2fa_limit/migration.sql).
-- Depends on 0402_ops_limits (the ops.limits setting and ops_limits_catalogue()) and on 0563 (the login limits it sits beside).
--
-- WHY. The code check after the password (POST /auth/local/2fa and its recovery-code and passkey siblings) counted attempts per account with the
-- per-ADDRESS number (login.ip_attempts, default 10 a minute). One account could therefore be guessed at 10 codes a minute from every address an
-- attacker has. The per-account number is now its own limit in the existing Settings > Security > Limits list, not a new setting:
-- login.twofactor_attempts (group sessions, default 5 a minute, range 3 to 50), the same range and default as the per-account sign-in limit.
-- The per-address check on the same route is unchanged.
-- ops_limits_catalogue() is an accumulating function, so it is patched in place at its end and never rebuilt from an old copy (the 1406 pattern).
-- Idempotent: a second run finds the row and changes nothing. No table, no column, no grant, no permission key; reading, audit and the System Admin
-- rule of admin_set_ops_limits are the 0402 ones.

DO $$
DECLARE
  d text;
  e text := E'),\n    jsonb_build_object(''key'', ''login.twofactor_attempts'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 5, ''min'', 3, ''max'', 50))';
  d2 text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('login.twofactor_attempts' IN d) > 0 THEN RETURN; END IF;
  -- The list ends with `))` just before the closing dollar quote, whichever migration added the last entry.
  d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
  IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
  EXECUTE d2;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('login_2fa_limit_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('login.twofactor_attempts'), 'setting', 'ops.limits'),
        'L-1: the second-factor code check gets its own per-account limit in Settings > Security > Limits (migration 9133).');
