# [DRAFT-PLAN] N-129: earned value cost indicators (CPI/CV)

Spec: docs/specs/n129-evm-cpi-cv.md. Migration range 3180-3209.

## Steps

1. Migration 3180 (+ mirror db/sql/3180_evm_cpi_cv.sql, byte-identical): the setting `dashboard.evm` {"enabled": false} guarded
   by settings_guarded_keys, the doors dashboard_evm_cfg / dashboard_evm_state / admin_set_dashboard_evm (the 0307 pattern),
   and the two KPI codes patched into the stored text of dashboard_settings_catalogue() (the 0307 idiom, idempotent).
2. API: dashboard-extras.service.ts computes CPI and CV while the switch is on (BAC from finance.budgets, EV from the latest
   is_global progress snapshot, AC from the Invoices read of 0673, the caller's Invoices regions; system-wide for the
   alert-rules job). Off: the codes are filtered out of the KPI list, so nothing shows, computes or alerts.
3. API: GET/PUT /settings/dashboard-evm (dashboard-evm.service/controller, the 0307 shape, step-up + If-Match + audit),
   wired in app.module.ts.
4. Contracts: openapi.yaml version entry 0.15.3180, the unit enums gain ratio and money, the two paths and the DashboardEvm
   schema; schema.d.ts regenerated.
5. Web: the Settings switch (Settings > Dashboard, the finance-readers screen pattern, EN/AR), the KPI value formatting of
   the new units, tests.
6. Tests: API (the doors and the gating), web vitest (the switch screen and the unit formatting).

## Notes

- Off by default; everything rides the existing catalogue KPI thresholds editor and the alert-rules job (0348, 0.15.432).
- Project-wide figures only; per-site EVM is out of scope (no site-level progress source).
- The catalogue text patch lands at number 3180; a later migration that re-creates dashboard_settings_catalogue() wholesale
  would drop the two codes — the merge order keeps them (later migrations must restate them).
