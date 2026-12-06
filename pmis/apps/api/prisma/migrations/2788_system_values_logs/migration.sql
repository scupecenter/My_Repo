-- 2788_system_values_logs (contract 0.15.2788, SETTINGS-GAP C): group `logs` of the System values screen (builds on 2785 and 2787).
-- Mirror: apps/api/prisma/migrations/2788_system_values_logs/migration.sql (kept identical).
--
-- Two lists the audit field-change trigger (audit_log_field_diff, migration 0044) already reads and no screen edited:
--   logs.field_changes.ignore_actions: action patterns (SQL LIKE, % is any text) whose audit rows write no per-field rows.
--   logs.field_changes.ignore_keys: field names (a leading or trailing * is a wildcard) that are never listed as a changed field.
-- Only the per-field detail is affected. The audit row itself, its hash chain and its before and after values are written as before, and the Audit Log keeps its 10 years.
-- A pattern is 2 to 58 letters, digits, underscores or dots with at most one % (or *) at each end, so a bare wildcard that would silence every field is refused. At most 100 entries, no repeats.
-- Replaces the catalogue with the earlier nine rows plus these two. Function body only: no table, no RLS change, no role, no permission key, no new grant.

CREATE OR REPLACE FUNCTION system_values_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT '[
    {"group": "timing", "key": "invitations.expiry_hours", "kind": "int", "min": 1, "max": 720, "default": 72},
    {"group": "timing", "key": "drafts.retention_days", "kind": "int", "min": 1, "max": 365, "default": 30},
    {"group": "timing", "key": "dashboard.snapshot_catchup_days", "kind": "int", "min": 1, "max": 31, "default": 7},
    {"group": "timing", "key": "mail.retry_minutes", "kind": "int_list", "min": 1, "max": 1440, "min_items": 1, "max_items": 10, "default": [1, 5, 15, 60, 240]},
    {"group": "calc", "key": "calc.baseline_include_d1", "kind": "bool", "default": true},
    {"group": "calc", "key": "calc.rfi_not_before_gate", "kind": "bool", "default": true},
    {"group": "calc", "key": "calc.milestone_ge_gate", "kind": "text_list", "pattern": "^MS([1-9]|[1-9][0-9])$", "min_items": 0, "max_items": 40, "default": []},
    {"group": "calc", "key": "calc.milestone_manual", "kind": "text_list", "pattern": "^MS([1-9]|[1-9][0-9])$", "min_items": 0, "max_items": 40, "default": ["MS4"]},
    {"group": "calc", "key": "calc.gate_lock_exempt_tasks", "kind": "text_list", "pattern": "^[A-Z][A-Z0-9]{0,9}[*]?$", "min_items": 0, "max_items": 40, "default": ["C1", "C2", "C3", "C4", "D1", "B14", "B15", "D18", "E2", "E3"]},
    {"group": "logs", "key": "logs.field_changes.ignore_actions", "kind": "text_list", "pattern": "^[%]?[a-z0-9_.]{2,58}[%]?$", "min_items": 0, "max_items": 100, "default": ["%.read", "%download%", "%export%", "%integrity%", "local_sign_in%", "%_locked"]},
    {"group": "logs", "key": "logs.field_changes.ignore_keys", "kind": "text_list", "pattern": "^[*]?[a-z0-9_.]{2,58}[*]?$", "min_items": 0, "max_items": 100, "default": ["version", "version_no", "updated_at", "created_at", "changed_at", "etag", "hash", "prev_hash", "*_hash", "via", "batch_id", "batch_row_id", "level_round", "path_frozen"]}
  ]'::jsonb
$$;
