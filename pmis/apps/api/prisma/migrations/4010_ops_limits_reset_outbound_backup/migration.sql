-- 4010_ops_limits_reset_outbound_backup (hardcoded-constants sweep, owner decision 2026-12-04): the password reset link lifetime and cooldown, the outbound
-- delivery claim and retry waits, and the missing-backup alert window join the operational limits (Settings > Security > Limits, setting ops.limits).
-- Defaults are the old numbers, so nothing changes until a System Admin saves a value (admin_set_ops_limits: reason, If-Match, step-up in the API,
-- min and max per key, audit row ops_limits_update).
-- Mirror: db/sql/4010_ops_limits_reset_outbound_backup.sql (kept identical to prisma/migrations/4010_ops_limits_reset_outbound_backup/migration.sql).
-- Stacked on 4007 (same catalogue, same patch pattern); the catalogue patch is independent of it and idempotent.
--
--   reset.link_minutes 30, reset.cooldown_minutes 2   auth_pwreset_request (161)
--   outbound.lease_minutes 2                           outbound_claim (612)
--   outbound.retry_first_minutes 1, outbound.retry_later_minutes 5   outbound_mark (612)
--   backup.alert_hours 24                              backup_missing_check (239)
--
-- Each function is patched in place from its live definition and the patch refuses to run if the text it replaces is not found exactly once.
-- Idempotent. No table, no permission, no role.

DO $$
DECLARE
  d text;
  p text := 'jsonb_build_array(';
  n int;
  spec text[][] := ARRAY[
    ARRAY['public.auth_pwreset_request(text,text,inet)', 'interval ''2 minutes''', 'make_interval(mins => public.ops_limit(''reset.cooldown_minutes''))'],
    ARRAY['public.auth_pwreset_request(text,text,inet)', 'interval ''30 minutes''', 'make_interval(mins => public.ops_limit(''reset.link_minutes''))'],
    ARRAY['public.outbound_claim(integer)', 'interval ''2 minutes''', 'make_interval(mins => public.ops_limit(''outbound.lease_minutes''))'],
    ARRAY['public.outbound_mark(uuid,boolean,integer,text)', 'interval ''1 minute''', 'make_interval(mins => public.ops_limit(''outbound.retry_first_minutes''))'],
    ARRAY['public.outbound_mark(uuid,boolean,integer,text)', 'interval ''5 minutes''', 'make_interval(mins => public.ops_limit(''outbound.retry_later_minutes''))'],
    ARRAY['public.backup_missing_check()', 'interval ''24 hours''', 'make_interval(hours => public.ops_limit(''backup.alert_hours''))']
  ];
  i int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('reset.link_minutes' IN d) = 0 THEN
    n := (length(d) - length(replace(d, p, ''))) / length(p);
    IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
    d := replace(d, p, p || E'\n    jsonb_build_object(''key'', ''reset.link_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 30, ''min'', 5, ''max'', 1440),'
    || E'\n    jsonb_build_object(''key'', ''reset.cooldown_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 2, ''min'', 1, ''max'', 60),'
    || E'\n    jsonb_build_object(''key'', ''outbound.lease_minutes'', ''group'', ''rates'', ''unit'', ''minutes'', ''default'', 2, ''min'', 1, ''max'', 30),'
    || E'\n    jsonb_build_object(''key'', ''outbound.retry_first_minutes'', ''group'', ''rates'', ''unit'', ''minutes'', ''default'', 1, ''min'', 1, ''max'', 60),'
    || E'\n    jsonb_build_object(''key'', ''outbound.retry_later_minutes'', ''group'', ''rates'', ''unit'', ''minutes'', ''default'', 5, ''min'', 1, ''max'', 1440),'
    || E'\n    jsonb_build_object(''key'', ''backup.alert_hours'', ''group'', ''rates'', ''unit'', ''hours'', ''default'', 24, ''min'', 1, ''max'', 168),');
    EXECUTE d;
  END IF;

  FOR i IN 1 .. array_length(spec, 1) LOOP
    SELECT pg_get_functiondef(spec[i][1]::regprocedure) INTO d;
    IF position(spec[i][3] IN d) > 0 THEN CONTINUE; END IF;
    n := (length(d) - length(replace(d, spec[i][2], ''))) / length(spec[i][2]);
    IF n <> 1 THEN RAISE EXCEPTION '%: % was not found exactly once (%)', spec[i][1], spec[i][2], n; END IF;
    d := replace(d, spec[i][2], spec[i][3]);
    EXECUTE d;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ops_limits_reset_outbound_backup_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('reset.link_minutes', 'reset.cooldown_minutes', 'outbound.lease_minutes', 'outbound.retry_first_minutes', 'outbound.retry_later_minutes', 'backup.alert_hours'), 'setting', 'ops.limits'),
        'Hardcoded-constants sweep: reset link, outbound retry and backup alert windows join Settings > Security > Limits (migration 4010).');
