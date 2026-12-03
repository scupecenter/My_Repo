-- 4876_public_rate_limit: the per-IP guard of the public read routes joins Settings > Security > Limits (ops.limits).
-- Mirror: db/sql/4876_public_rate_limit.sql (kept identical to prisma/migrations/4876_public_rate_limit/migration.sql).
-- Depends on 0402_ops_limits (ops_limits_catalogue()) and on every migration that patched it (the row goes at the end, whichever is last).
--
-- Why: the public reads that need no session (the login page, the public identity and logo) were throttled at a fixed 120 requests per IP per minute in the
-- code (PUBLIC_LIMIT_PER_IP in the login-page and ui-identity services). One more limit in the existing list, not a new setting:
-- rate.public_per_minute (default 120, the former code value, so nothing changes until an admin saves; range 10 to 6000 - it cannot be switched off,
-- a public route keeps its guard). The credential throttles (password reset, sign-in) stay fixed in the code: they are attack barriers, not tuning knobs.
-- ops_limits_catalogue() is an accumulating function, so it is patched in place and never rebuilt from an old copy (the 1406 pattern).
-- Idempotent: a second run finds the row and changes nothing. No table, no data written, no permission widened.

DO $$
DECLARE
  d text;
  e text := E'),\n    jsonb_build_object(''key'', ''rate.public_per_minute'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 120, ''min'', 10, ''max'', 6000))';
  d2 text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('rate.public_per_minute' IN d) > 0 THEN RETURN; END IF;
  -- The list ends with `))` just before the closing dollar quote, whichever migration added the last entry.
  d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
  IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
  EXECUTE d2;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('public_rate_limit_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('rate.public_per_minute'), 'setting', 'ops.limits'),
        'The per-IP guard of the public read routes joins Settings > Security > Limits (migration 4876).');
