# L4: the dashboard card "Open work in every register" (0.15.891, migration 0891)

Problem: only a few registers had an operational dashboard card. This card covers every register of the catalogue without a fixed list.

Rules: read only, additive, no table, no data change, no grant or permission change. Counts and ages, no amounts. EN and AR.

- Source: `register_definitions` (active and enabled) and `register_records` in state entry, in_review or in_approval. A register added later appears without code.
- Rights: each register needs the view right of its own module (`access.regions(module_key, 'view')`) and the dashboard region scope. A register the caller may not see is not named. No visible register: `available: false`.
- Figures per register: waiting (total), per state, oldest age in days (since the level opened, last update when it has none), idle and overdue. Most waiting first; registers with nothing waiting are left out.
- Idle: a waiting record with no change for `idle_days` days (default 30). Overdue: a waiting record whose date field chosen for its register lies before today. The field comes from the setting, else a date field called `due_date` when the register has one; a register with neither shows no overdue figure (null, "no due date field"). Approved records are not counted: their closing status differs per register and has no common field.
- Settings: `dashboard.registers_open` ({idle_days, due_fields}) in Settings > Dashboard, `GET/PUT /settings/dashboard/registers-open` (System Admin or all-regions `admin.settings` delegate, reason, If-Match, audited `registers_open_update`), same shape as the snapshot weekday (0570), functions `registers_open_cfg_json` and `admin_save_registers_open`; the due field is chosen among the date-type fields of `register_fields`. Card code `ops_registers` in Settings > Dashboard (show, hide, order per tab), patched into `dashboard_settings_catalogue()` at the regions anchor, idempotent.
- Reuse: the existing ops card mechanism (`GET /dashboard/ops`, `dashboardL4.tsx`, the catalogue patch of 0703). The card opens the register screen `/registers/<key>`.
- Not included: approved (closed) records and per-register status rules; the dedicated cards (invoices, warehouse, risks and issues) keep theirs.
