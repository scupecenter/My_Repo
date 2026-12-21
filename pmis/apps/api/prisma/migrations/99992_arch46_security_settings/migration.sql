-- ARCH46-33/34 (2026-12-21): the idempotency enforcement mode and the external audit anchor join
-- Settings > Security > Limits (ops.limits catalogue), next to idempotency.retention_hours.
--   idempotency.required_mode  2 refuse a mutating operation without an Idempotency-Key (default),
--                              1 run and warn, 0 off. The web client always sends a stable key.
--   anchor.external_enabled    1 ship the sealed audit/security chain head to the external anchor
--                              destination configured on the server (LOG_ANCHOR_EXTERNAL_URL +
--                              LOG_ANCHOR_EXTERNAL_SECRET, HMAC-signed, never shown on a screen).
--   anchor.require_external    1 a failed external anchor fails the integrity run (default 0).
--   anchor.retention_days      local anchor lines older than this move to a sealed archive file
--                              whose hash becomes the genesis reference (default 365).
-- Defines no function, table or policy, so the 9997 policy sweep and 9998 definer patch stay final.
DO $$
DECLARE
  d text;
  d2 text;
  e text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  FOREACH e IN ARRAY ARRAY[
    E'),\n    jsonb_build_object(''key'', ''idempotency.required_mode'', ''group'', ''exports'', ''unit'', ''count'', ''default'', 2, ''min'', 0, ''max'', 2))',
    E'),\n    jsonb_build_object(''key'', ''anchor.external_enabled'', ''group'', ''system'', ''unit'', ''switch'', ''default'', 1, ''min'', 0, ''max'', 1))',
    E'),\n    jsonb_build_object(''key'', ''anchor.require_external'', ''group'', ''system'', ''unit'', ''switch'', ''default'', 0, ''min'', 0, ''max'', 1))',
    E'),\n    jsonb_build_object(''key'', ''anchor.retention_days'', ''group'', ''system'', ''unit'', ''days'', ''default'', 365, ''min'', 30, ''max'', 3650))'
  ] LOOP
    IF position(split_part(split_part(e, '''key'', ''', 2), '''', 1) IN d) > 0 THEN CONTINUE; END IF;
    d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
    IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
    d := d2;
  END LOOP;
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('arch46_security_settings_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('idempotency.required_mode', 'anchor.external_enabled', 'anchor.require_external', 'anchor.retention_days'),
          'setting', 'ops.limits'),
        'ARCH46-33/34: mandatory idempotency mode and external audit anchor settings join Settings > Security > Limits (migration 99992).');
