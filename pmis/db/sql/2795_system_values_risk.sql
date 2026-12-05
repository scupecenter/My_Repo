-- 2795_system_values_risk (contract 0.15.2795, SETTINGS-GAP G / SET-GAP-G): group `dash` of the System values screen (builds on 2785, 2787, 2788, 2789, 2792 and 2793).
-- Mirror: apps/api/prisma/migrations/2795_system_values_risk/migration.sql (kept identical).
--
-- The bands of the 5x5 risk matrix sat in the API code (RISK_BANDS of dashboard-extras.rules.ts; the owner decision of 2026-11-15 asks for a setting for the
-- administrator). One list, dashboard.risk_band_limits (three whole numbers 1 to 25, ascending, default [4, 9, 16]): the top score of the low, medium and high
-- bands; critical is every score above the third up to 25. The API reads it with calc_setting() and falls back to the old bands when a value is missing, not
-- three ascending whole numbers or out of range. The default equals the former constants, so nothing changes until a value is saved.
-- Replaces the catalogue with the earlier nineteen rows plus this one. Function body only: no table, no RLS change, no role, no permission key, no new grant.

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
    {"group": "dash", "key": "dashboard.ops_due_soon_days", "kind": "int", "min": 1, "max": 90, "default": 7},
    {"group": "dash", "key": "dashboard.curve_default_weeks", "kind": "int", "min": 2, "max": 52, "default": 12},
    {"group": "dash", "key": "dashboard.curve_max_weeks", "kind": "int", "min": 2, "max": 52, "default": 26},
    {"group": "dash", "key": "exports.weekly_pack_scurve_weeks", "kind": "int", "min": 4, "max": 104, "default": 26},
    {"group": "dash", "key": "exports.weekly_pack_top_risks", "kind": "int", "min": 1, "max": 50, "default": 10},
    {"group": "dash", "key": "dashboard.risk_band_limits", "kind": "int_list", "min": 1, "max": 25, "min_items": 3, "max_items": 3, "default": [4, 9, 16]}
  ]'::jsonb
$$;
