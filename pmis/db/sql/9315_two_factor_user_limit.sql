-- 9315_two_factor_user_limit (contract 0.15.9315): L-1, two-factor attempts get their own per-account limit.
-- Mirror: db/sql/9315_two_factor_user_limit.sql (kept byte-identical).
-- Depends on 0913 (the catalogue tail it patches).
--
-- WHY. The API limits two-factor code tries per account (2fa:user:<id> in auth.service.ts), but the number it
-- used was the per-address one (login.ip_attempts): an admin raising the address limit for a big office behind
-- NAT quietly raised the per-account two-factor limit too, and lowering it for a rough network could lock
-- legitimate users out of their second factor. The two knobs have nothing to do with each other.
--
-- WHAT THIS CHANGES. One more row in ops_limits_catalogue(): login.two_factor_attempts (group sessions, default
-- 5, range 3-50, the same shape as login.identifier_attempts). The API reads it through loginLimits(). Nothing
-- else: ops_limits_catalogue() is an accumulating function, so it is patched in place and never rebuilt from an
-- old copy. Idempotent: a second run finds the row and changes nothing. No table, no data written, no grant or
-- permission change.

DO $$
DECLARE
  d text;
  tail text := E'''max'', 6000))';
  n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('login.two_factor_attempts' IN d) > 0 THEN RETURN; END IF;
  -- The list ends with the entry of the migration that touched it last (0913 rates: 'max', 6000).
  n := (length(d) - length(replace(d, tail, ''))) / length(tail);
  IF n <> 1 THEN
    RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found';
  END IF;
  d := replace(d, tail, left(tail, length(tail) - 1) || E',\n    jsonb_build_object(''key'', ''login.two_factor_attempts'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 5, ''min'', 3, ''max'', 50))');
  EXECUTE d;
END $$;
