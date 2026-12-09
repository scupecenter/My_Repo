-- 4008_ops_limits_public_timeouts (hardcoded-constants sweep, owner decision 2026-12-04): the public page request cap, the PDF engine limits and the
-- outbound call timeout join the operational limits (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing
-- changes until a System Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row ops_limits_update).
-- Mirror: db/sql/4008_ops_limits_public_timeouts.sql (kept identical to prisma/migrations/4008_ops_limits_public_timeouts/migration.sql).
--
--   public.per_ip_per_minute 120 (login-page.service.ts, ui-identity.service.ts), pdf.timeout_seconds 30 and pdf.max_parallel 2 (pdf.service.ts),
--   outbound.timeout_seconds 10 (integrations/outbound.service.ts).
--
-- The numbers were never in SQL. ops_limits_catalogue() is an accumulating function, so it is patched in place from its live definition; the patch
-- refuses to run if the start of the list is not found exactly once. Idempotent. No table, no permission.

DO $$
DECLARE
  d text;
  p text := 'jsonb_build_array(';
  n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('public.per_ip_per_minute' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''public.per_ip_per_minute'', ''group'', ''rates'', ''unit'', ''per_minute'', ''default'', 120, ''min'', 10, ''max'', 6000),'
    || E'\n    jsonb_build_object(''key'', ''pdf.timeout_seconds'', ''group'', ''rates'', ''unit'', ''seconds'', ''default'', 30, ''min'', 5, ''max'', 300),'
    || E'\n    jsonb_build_object(''key'', ''pdf.max_parallel'', ''group'', ''rates'', ''unit'', ''renders'', ''default'', 2, ''min'', 1, ''max'', 8),'
    || E'\n    jsonb_build_object(''key'', ''outbound.timeout_seconds'', ''group'', ''rates'', ''unit'', ''seconds'', ''default'', 10, ''min'', 2, ''max'', 60),';
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_public_timeouts_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('public.per_ip_per_minute', 'pdf.timeout_seconds', 'pdf.max_parallel', 'outbound.timeout_seconds'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the public page cap, PDF limits and outbound timeout join Settings > Security > Limits (migration 4008).');
