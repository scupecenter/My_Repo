-- 4007_ops_limits_self_service (hardcoded-constants sweep, owner decision 2026-12-04): the password reset and self-service attempt caps join the
-- operational limits (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes until a System Admin
-- saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row ops_limits_update).
-- Mirror: db/sql/4007_ops_limits_self_service.sql (kept identical to prisma/migrations/4007_ops_limits_self_service/migration.sql).
--
--   reset.request_per_ip 10, reset.request_per_identifier 3, reset.confirm_per_ip 20, reset.window_minutes 60 (password-reset.service.ts).
--   self.password_change_per_minute 10, self.email_change_per_minute 5, self.phone_change_per_minute 5,
--   self.email_verify_resend_per_minute 3, self.email_verify_per_minute 10, self.two_factor_per_minute 10 (auth.service.ts, profile.service.ts).
--
-- The counters live in the API (in memory, one process); the numbers were never in SQL. ops_limits_catalogue() is an accumulating function, so it is
-- patched in place from its live definition; the patch refuses to run if the start of the list is not found exactly once. Idempotent. No table, no permission.

DO $$
DECLARE
  d text;
  p text := 'jsonb_build_array(';
  n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('reset.request_per_ip' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''reset.request_per_ip'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 10, ''min'', 1, ''max'', 1000),'
    || E'\n    jsonb_build_object(''key'', ''reset.request_per_identifier'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 3, ''min'', 1, ''max'', 100),'
    || E'\n    jsonb_build_object(''key'', ''reset.confirm_per_ip'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 20, ''min'', 1, ''max'', 1000),'
    || E'\n    jsonb_build_object(''key'', ''reset.window_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 60, ''min'', 5, ''max'', 1440),'
    || E'\n    jsonb_build_object(''key'', ''self.password_change_per_minute'', ''group'', ''sessions'', ''unit'', ''per_minute'', ''default'', 10, ''min'', 1, ''max'', 100),'
    || E'\n    jsonb_build_object(''key'', ''self.email_change_per_minute'', ''group'', ''sessions'', ''unit'', ''per_minute'', ''default'', 5, ''min'', 1, ''max'', 100),'
    || E'\n    jsonb_build_object(''key'', ''self.phone_change_per_minute'', ''group'', ''sessions'', ''unit'', ''per_minute'', ''default'', 5, ''min'', 1, ''max'', 100),'
    || E'\n    jsonb_build_object(''key'', ''self.email_verify_resend_per_minute'', ''group'', ''sessions'', ''unit'', ''per_minute'', ''default'', 3, ''min'', 1, ''max'', 100),'
    || E'\n    jsonb_build_object(''key'', ''self.email_verify_per_minute'', ''group'', ''sessions'', ''unit'', ''per_minute'', ''default'', 10, ''min'', 1, ''max'', 100),'
    || E'\n    jsonb_build_object(''key'', ''self.two_factor_per_minute'', ''group'', ''sessions'', ''unit'', ''per_minute'', ''default'', 10, ''min'', 1, ''max'', 100),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_self_service_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('reset.request_per_ip', 'reset.request_per_identifier', 'reset.confirm_per_ip', 'reset.window_minutes', 'self.password_change_per_minute', 'self.email_change_per_minute', 'self.phone_change_per_minute', 'self.email_verify_resend_per_minute', 'self.email_verify_per_minute', 'self.two_factor_per_minute'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the password reset and self-service attempt caps join Settings > Security > Limits (migration 4007).');
