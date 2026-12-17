-- 9345_two_factor_limit_settings (contract 0.15.9345, SEC-LOCKOUT-LIMITS-SETTINGS): the per-account two-factor
-- code limit is a Settings entry. Mirror: db/sql/9345_two_factor_limit_settings.sql (kept byte-identical).
-- Depends on 0402 (ops_limits_catalogue); the patch is anchor-free, so any catalogue migration may land first.
--
-- WHY. The API limits two-factor code tries per account (2fa:user:<id>), but the number was the per-address one
-- (login.ip_attempts): an admin raising the address limit for a big office behind NAT quietly raised the
-- per-account two-factor limit too, and lowering it for a rough network could lock legitimate users out of their
-- second factor. The two knobs have nothing to do with each other. This migration is the catalogue and Settings
-- wiring of that limit in one place (the lockout-limits consolidation; PR #2613's rows are dead since 9316
-- removed the password lock).
--
-- WHAT THIS CHANGES. One more row in ops_limits_catalogue(): login.two_factor_attempts (group sessions, default
-- 5, range 3-50, the same shape as login.identifier_attempts). ops_limits_catalogue() is an accumulating
-- function, so it is patched in place and never rebuilt from an old copy, and the patch anchors on the end of
-- the list (the 1406 pattern), not on the entry of one earlier migration. Idempotent: a second run (or a replay
-- after 9315, which carries the same row) finds the row and changes nothing. No table, no data written, no grant
-- or permission change.

DO $$
DECLARE
  d text;
  e text := E'),\n    jsonb_build_object(''key'', ''login.two_factor_attempts'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 5, ''min'', 3, ''max'', 50))';
  d2 text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('login.two_factor_attempts' IN d) > 0 THEN RETURN; END IF;
  -- The list ends with `))` just before the closing dollar quote, whichever migration added the last entry.
  d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
  IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
  EXECUTE d2;
END $$;
