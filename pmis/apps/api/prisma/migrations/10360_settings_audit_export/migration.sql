-- 10360_settings_audit_export (C2-5): export/print of the general settings audit log (item: export/print of the settings audit log (JSON/CSV) + actor/date filters).
-- Mirror: db/sql/10360_settings_audit_export.sql (kept byte-identical).
--
-- The settings audit log is the audit_log rows with entity_type = 'setting', read through the same reader (log_audit_read) and the same
-- counter (log_audit_count) as the Audit Log screen, so the export never sees a row the reader may not see and never cuts a row: above the
-- export cap (export.max_rows) the export is refused with 422 too_many_rows, or runs as the existing audit_export job. The only new
-- database object is a partial index that serves the export and the recent-changes list (C2-6): the settings rows, newest first. The
-- audit log already has an index on (entity_type, entity_id) and on (at); this one answers the export's (at DESC, id DESC) order for
-- settings rows without scanning the whole log.
-- No new table, no new function, no permission change. Additive.

CREATE INDEX audit_log_settings_export_idx ON public.audit_log (at DESC, id DESC) WHERE entity_type = 'setting';

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_audit_export_applied', 'workflow', NULL,
        jsonb_build_object('index', 'audit_log_settings_export_idx', 'purpose', 'export/print of the general settings audit log'),
        'C2-5 (migration 10360): export/print of the general settings audit log (JSON/CSV) with actor/date/setting/section filters. (migration 10360).');
