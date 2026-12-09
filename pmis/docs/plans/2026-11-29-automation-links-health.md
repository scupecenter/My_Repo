# Automation and links health (S4)

Migration 1043 (additive: two functions, one trigger; no table, no setting). Contract 0.15.1043.

- **Checked first**: link health counts (#778, `register_link_health`), orphan report (0660), data quality board (D3, #934), auto-fill rules (`registers.link_derive`), the link catalogue with its `enforce` switch (0713). None gave one page for links and automation, so this page reads them and adds only the voided count, the rule status and the clean guard.
- **Change**: `automation_health(limit)` (System Admin, read only); trigger `b_link_enforce_clean` on `register_links` (OFF to ON only when no record names nothing); web `Settings > Data > Automation` with cards, link rows, rule rows and the Enforce switch (calls the existing catalogue save, with reason and audit).
- **Stacked on** `feat/link-health` (#778) for `register_link_health` and `link_derive_json`.
- **Tests**: `AutomationHealth.test.tsx`, API `automation-health.test.ts`, Playwright `automation-health.spec.ts` (EN/AR).
