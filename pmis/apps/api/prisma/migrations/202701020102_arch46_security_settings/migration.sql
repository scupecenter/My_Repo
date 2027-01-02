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
-- Catalogue rows only (ARC-03 cat_ops_limit); defines no function, table or policy.
SELECT public.cat_ops_limit_upsert('idempotency.required_mode', 'exports', 'count', 2, 0, 2, false, false, 9001);
SELECT public.cat_ops_limit_upsert('anchor.external_enabled', 'system', 'switch', 1, 0, 1, false, false, 9002);
SELECT public.cat_ops_limit_upsert('anchor.require_external', 'system', 'switch', 0, 0, 1, false, false, 9003);
SELECT public.cat_ops_limit_upsert('anchor.retention_days', 'system', 'days', 365, 30, 3650, false, false, 9004);

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('arch46_security_settings_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('idempotency.required_mode', 'anchor.external_enabled', 'anchor.require_external', 'anchor.retention_days'),
          'setting', 'ops.limits'),
        'ARCH46-33/34: mandatory idempotency mode and external audit anchor settings join Settings > Security > Limits (migration 202701020102).');
