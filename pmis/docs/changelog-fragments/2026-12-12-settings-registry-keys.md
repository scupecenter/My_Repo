# 0.15.10182 — Settings registry: remaining seeded keys

The twelve live seeded keys the completeness check still flagged (`calc.baseline_include_d1`,
`calc.gate_lock_exempt_tasks`, `calc.milestone_ge_gate`, `calendar.holiday_import_existing`,
`dashboard.pipeline_variant`, `integrations.gate_passed_enabled`, `logs.audit.full_reader_roles`,
`logs.audit.team_lead_roles`, `logs.retention`, `qc.snag_severities_version`,
`two_factor.enrol_code_hours`, `warehouse.central_name`) are declared once in the settings registry
with their verified default, validation, global scope, Arabic/English editor labels, owner door,
screen and where-used consumers; no default changes and admin-set values are untouched. Two flagged
names are dead and excluded with their rows removed: `calc.ptw_hse_check_keys` (removed in 0018, Q78)
and `dashboard.snapshot_every_days` (unused since 0046, Q127).
