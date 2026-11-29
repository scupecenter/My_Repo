# L4: the dashboard card "Open work in every register" (0.15.891, migration 0891)

Problem: only a few registers had an operational dashboard card. This card covers every register of the catalogue without a fixed list.

Rules: read only, additive, no table, no data change, no grant or permission change. Counts and ages, no amounts. EN and AR.

- Source: `register_definitions` (active and enabled) and `register_records` in state entry, in_review or in_approval. A register added later appears without code.
- Rights: each register needs the view right of its own module (`access.regions(module_key, 'view')`) and the dashboard region scope. A register the caller may not see is not named. No visible register: `available: false`.
- Figures per register: waiting (total), per state, oldest age in days (since the level opened, last update when it has none). Most waiting first; registers with nothing waiting are left out.
- Settings: card code `ops_registers` in Settings > Dashboard (show, hide, order per tab), patched into `dashboard_settings_catalogue()` at the regions anchor, idempotent.
- Reuse: the existing ops card mechanism (`GET /dashboard/ops`, `dashboardL4.tsx`, the catalogue patch of 0703). The card opens the register screen `/registers/<key>`.
- Not included: per-register overdue or idle rules (each register has its own status fields); they stay with the dedicated cards (invoices, warehouse, risks and issues).
