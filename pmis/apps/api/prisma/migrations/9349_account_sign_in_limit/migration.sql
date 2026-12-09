-- 9349_account_sign_in_limit (contract 0.15.9349, #3594 batch-3 note): a per-account sign-in cap across all addresses.
-- Mirror: db/sql/9349_account_sign_in_limit.sql (kept byte-identical).
-- Depends on 0402 (ops_limits_catalogue); the patch is anchor-free, so any catalogue migration may land before or after.
--
-- WHY. 9316 (M-3) throttles wrong passwords per (account, address) and per address. An attacker rotating through many addresses
-- stays under every one of those counters while the account takes unlimited guesses.
--
-- WHAT THIS CHANGES. Two more rows in ops_limits_catalogue(): login.account_attempts (free failures per account across all
-- addresses, default 20, range 5-1000) and login.account_window_seconds (the window they are counted in, default 3600, range
-- 60-86400), both group sessions. Past the cap the API applies the same progressive wait as the other sign-in throttles and writes
-- one security-log alert per window per account. The function is patched in place from its live body at the end of the list (the
-- 1406 pattern); idempotent. No table, no data written, no grant or permission change.

DO $$
DECLARE
  d text;
  e text := E'),\n    jsonb_build_object(''key'', ''login.account_attempts'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 20, ''min'', 5, ''max'', 1000),\n    jsonb_build_object(''key'', ''login.account_window_seconds'', ''group'', ''sessions'', ''unit'', ''seconds'', ''default'', 3600, ''min'', 60, ''max'', 86400))';
  d2 text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('login.account_attempts' IN d) > 0 THEN RETURN; END IF;
  d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
  IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
  EXECUTE d2;
END $$;
