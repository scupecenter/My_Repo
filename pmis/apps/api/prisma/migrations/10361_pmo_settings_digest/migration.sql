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

INSERT INTO settings (key, value, description)
VALUES ('pmo.settings_digest',
        '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb,
        'Weekly summary of PMO settings changes for the portfolio board (C2-6): the day/time, the recipients (board members), the channel (in-app/email through the unified notifications module) and the per-member opt-outs. Off by default.')
ON CONFLICT (key) DO NOTHING;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_settings_digest_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pmo.settings_digest', 'enabled', false),
        'C2-6 (migration 10361): weekly summary of PMO settings changes for the portfolio board; digest settings seeded off by default. (migration 10361).');
