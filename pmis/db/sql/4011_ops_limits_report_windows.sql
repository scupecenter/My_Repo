-- 4011_ops_limits_report_windows (hardcoded-constants sweep, owner decision 2026-12-04): the report windows join the operational limits
-- (Settings > Security > Limits, setting ops.limits). Defaults are the old numbers, so nothing changes until a System Admin saves a value
-- (admin_set_ops_limits: reason, If-Match, step-up in the API, min and max per key, audit row ops_limits_update).
-- Mirror: db/sql/4011_ops_limits_report_windows.sql (kept identical to prisma/migrations/4011_ops_limits_report_windows/migration.sql).
--
--   curve.default_weeks       (12, 2..26):   the progress-curve window when the caller does not pass `weeks` (progress-curve.service.ts wrote 12).
--                                            The request ceiling (26) stays in code: it guards the compute, it is not a policy.
--   weekly_pack.scurve_weeks  (26, 4..104):  weekly snapshots in the S-curve sheet of the weekly pack (weekly-pack.service.ts wrote 26).
--   weekly_pack.top_risks     (10, 1..50):   highest open risks listed in the weekly pack (weekly-pack.service.ts wrote 10).
--
-- The numbers are enforced by the API (they were never in SQL). ops_limits_catalogue() is an accumulating function, so it is patched in
-- place from its live definition; the patch refuses to run if the start of the list is not found exactly once. Idempotent. No table, no permission.

DO $$
DECLARE
  d text;
  p text := 'jsonb_build_array(';
  n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('curve.default_weeks' IN d) > 0 THEN RETURN; END IF;
  n := (length(d) - length(replace(d, p, ''))) / length(p);
  IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
  d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''curve.default_weeks'', ''group'', ''rows'', ''unit'', ''weeks'', ''default'', 12, ''min'', 2, ''max'', 26),'
    || E'\n    jsonb_build_object(''key'', ''weekly_pack.scurve_weeks'', ''group'', ''exports'', ''unit'', ''weeks'', ''default'', 26, ''min'', 4, ''max'', 104),'
    || E'\n    jsonb_build_object(''key'', ''weekly_pack.top_risks'', ''group'', ''exports'', ''unit'', ''entries'', ''default'', 10, ''min'', 1, ''max'', 50),');
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_report_windows_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('curve.default_weeks', 'weekly_pack.scurve_weeks', 'weekly_pack.top_risks'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: the report windows join Settings > Security > Limits (migration 4011).');
