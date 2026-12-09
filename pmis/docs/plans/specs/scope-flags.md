# Scope flags (LS-6, Settings fix B5, migration 1093)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

the owner, 2026-11-29 12:50: the workflow scope flags become a Settings-managed list, with care for the workflow engine.

- Before: a scope flag was a fixed value of the CHECK of `scenario_task_rules.flag_expr` and of the CASE of `site_flag` (0052,
  0124): a new flag needed a migration.
- Now: table `scope_flags` (code, label EN/AR, is_system, expr_cols, is_active) behind `GET/PUT /settings/scope-flags` (reason,
  If-Match, audited `scope_flags_update`), screen Settings > SLA > Scope flags. The eight engine flags (`cw`, `tower`,
  `adaption_only`, `utility`, `hlc`, `rfi`, `te`, `hub_terminal`) keep their code and their definition; only the labels are editable.
- A new flag is an OR over the six site scope columns (`scope_tower_erection`, `scope_site_adaption`, `scope_utility_power`,
  `scope_hlc_fiber`, `scope_te_full`, `scope_te_ip_router_only`) and evaluates through the same `site_flag` door; the Scenario
  rules accept every active flag of the list. `hub_terminal` stays the engine flag that reads the site type (0124).
- A flag is hidden (`is_active` false), never deleted; a hidden flag is refused by the rule writer while existing rules keep it
  (the foreign key keeps the history). RLS and team_scope_match do not read scope flags and are unchanged.

## Done (verified 2026-12-09)

- migration 1093_scope_flags_settings (scope_flags table, hide-never-delete)
- scope-flag reads in scenario.service.ts and sites.service.ts
- pages/settings/ScopeFlags.tsx
- the eight engine flags keep their codes
- the stale status line confirmed accurate
