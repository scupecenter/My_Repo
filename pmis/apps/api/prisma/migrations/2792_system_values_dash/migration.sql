-- 2792_system_values_dash (contract 0.15.2792, SETTINGS-GAP E): group `dash` of the System values screen (builds on 2785, 2787, 2788 and 2789).
-- Mirror: apps/api/prisma/migrations/2792_system_values_dash/migration.sql (kept identical).
--
-- Two numbers that sat in the API code (dashboard-ops.rules.ts, L4) and now have a setting each:
--   dashboard.ops_stale_days (1 to 365, default 30): an open risk or issue that has not changed for this many days counts as stale on the Operations dashboard.
--   dashboard.ops_due_soon_days (1 to 90, default 7): an open invoice due within this many days counts as due soon.
-- The API reads them with calc_setting() and falls back to the old numbers; the pure rules take them as parameters. Defaults equal the former constants, so nothing changes until a value is saved.
-- Replaces the catalogue with the earlier thirteen rows plus these two. Function body only: no table, no RLS change, no role, no permission key, no new grant.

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
    {"group": "logs", "key": "logs.field_changes.ignore_keys", "kind": "text_list", "pattern": "^[*]?[a-z0-9_.]{2,58}[*]?$", "min_items": 0, "max_items": 100, "default": ["version", "version_no", "updated_at", "created_at", "changed_at", "etag", "hash", "prev_hash", "*_hash", "via", "batch_id", "batch_row_id", "level_round", "path_frozen"]},
    {"group": "misc", "key": "dashboard.health_approved_factors", "kind": "text_list", "pattern": "^[DIPBSF]$", "min_items": 0, "max_items": 6, "default": ["D", "I"]},
    {"group": "misc", "key": "warehouse.central_name", "kind": "text", "min_len": 1, "max_len": 80, "default": "Central Warehouse"},
    {"group": "dash", "key": "dashboard.ops_stale_days", "kind": "int", "min": 1, "max": 365, "default": 30},
    {"group": "dash", "key": "dashboard.ops_due_soon_days", "kind": "int", "min": 1, "max": 90, "default": 7}
  ]'::jsonb
$$;
