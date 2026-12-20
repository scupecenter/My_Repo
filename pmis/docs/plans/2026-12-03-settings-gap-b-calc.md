# SETTINGS-GAP B: System values, group `calc` (2026-12-03)

Stacked on gap A (#2421, migration 2785). Adds the group `calc` to the same door: five keys the calculation reads from the settings table and no screen edited.

| Key | Kind | Default |
| --- | --- | --- |
| `calc.baseline_include_d1` | yes/no | yes |
| `calc.rfi_not_before_gate` | yes/no | yes |
| `calc.milestone_ge_gate` | milestone codes MS1 to MS99 | none (Q76) |
| `calc.milestone_manual` | milestone codes | MS4 |
| `calc.gate_lock_exempt_tasks` | task codes, trailing `*` = prefix | C1 to C4, D1, B14, B15, D18, E2, E3 |

Left out on purpose: `imports.master_order_status_derived` (a guarded key with its own audited path).

Migration 2787 replaces `system_values_catalogue()` (old four rows plus five) and `admin_save_system_values()` (adds the `text_list` check: shape by pattern, no repeats, at most 40). Readers are unchanged. A save applies from the next calculation and recalculates no site. No table, RLS, role, permission key or grant change.

Tests: web card test (defaults, bad code refused, list and switch saved), limits helper; API pure test (mirror identical, catalogue). The API suite runs in CI.

Rollback: re-run the 2785 function bodies. Saved values stay in `settings`; delete the key rows to return to the defaults.
