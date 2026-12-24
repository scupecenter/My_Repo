-- 10361_pmo_settings_digest (C2-6): change digests — the weekly summary of PMO settings changes for the portfolio board (item: weekly summary of PMO settings changes for the portfolio board).
-- Mirror: db/sql/10361_pmo_settings_digest.sql (kept byte-identical).
--
-- The digest is generated on demand from the audit log (the settings rows with entity_type = 'setting' and a `pmo.*` key), so there is no
-- new table and no new writer: the only stored row is the digest's own settings, in the generic settings table, off by default
-- (enabled false: the on-demand page is the value; the push waits for the scheduling/notifications module and is never switched on here).
--   pmo.settings_digest: { version, enabled, day (0 = Sunday .. 6 = Saturday, 1 = Monday), time ("09:00"), channel ("in_app" | "email"),
--   recipients (user ids of the portfolio board members), unsubscribed (user ids that opted out) }.
-- The recent-changes list (the other C2-6 item) needs no new row at all: it reads the same audit rows through log_audit_read, served by the
-- partial index of migration 10360. No permission change. Additive.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.settings_digest',
        '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb,
        'Weekly summary of PMO settings changes for the portfolio board (C2-6): the day/time, the recipients (board members), the channel (in-app/email through the unified notifications module) and the per-member opt-outs. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_settings_digest_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pmo.settings_digest', 'enabled', false),
        'C2-6 (migration 10361): weekly summary of PMO settings changes for the portfolio board; digest settings seeded off by default. (migration 10361).');

-- The pmo.settings_digest key declared in the central registry (9639), so the completeness
-- check stays empty. Guarded: on a fresh install this migration (10361) runs before the
-- registry (9639) in lexical order, so 9912_pmo_settings_digest_registry_guard declares the
-- key there; on an existing install the insert below runs. Same row, same default.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.settings_digest', 'pmo', 'object', '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb, 'admin_save_setting', '/dashboard/pmo-settings-digest', 'Weekly summary of PMO settings changes for the portfolio board (migration 10361): the day and time, the recipients (board members), the channel (in-app or email through the central notifications path) and the per-member opt-outs. Off by default.', 'pmo settings digest (10361): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","day","time","channel","recipients","unsubscribed"]}'::jsonb, '{"control":"json","section":"data/system","label_en":"PMO settings digest","label_ar":"ملخص إعدادات مكتب إدارة المشاريع","order":101}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb, '[{"surface":"web","route":"/dashboard/pmo-settings-digest","en":"PMO settings digest screen","ar":"شاشة ملخص إعدادات مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
