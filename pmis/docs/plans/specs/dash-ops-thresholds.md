# L4 ops-card thresholds as dashboard settings (migration 2775)

Audit finding (dashboard widgets): the L4 ops card counted open risks and issues idle for 30 days or more as stale, and approved invoices due within 7 days as due soon; both were constants of `dashboard-ops.rules.ts` (`STALE_DAYS`, `DUE_SOON_DAYS`) with no Settings control.

- Both are now keys of the dashboard setting (migration 0108): `ops_stale_days` (whole, 1 to 365, default 30) and `invoice_due_soon_days` (whole, 0 to 365, default 7), edited in Settings > Dashboard with the same rules as every dashboard setting save (`admin.settings` edit for all regions, reason, If-Match, audited with before and after).
- `dashboard_settings_json()` and `admin_save_dashboard_settings()` are patched in place from their stored text (as 1365), idempotent, raising when the text has not the expected shape. A save without the two keys keeps the stored values, exactly as `stale_idle_days` (0113).
- The ops service reads the thresholds once per ops-card request and passes them to `staleSummary` / `invoicesSummary`; the constants stay as the defaults and as the test surface.
- Mirror `db/sql/2775_dash_ops_thresholds.sql` and the prisma migration are byte-identical (cmp).
- Mock dashboard settings carry both keys; EN/AR labels and notes; schema.d.ts regenerated from the contract.
- Tests: `dashboard-ops.rules.test.ts` gains both-threshold cases (29 tests pass locally, vitest 2). DB-backed suite (`f20-dashboard-settings.test.ts`) and web suite: CI.
- Stacked on migration 2774 (branch feat/template-blank-rows). No table, permission key or role change.

# Follow-up: register board record cap as an Ops limit (migration 2776)

Audit finding (register forms): `ALL_CAP = 2000` in the web Register page decided how many records the board, map, gallery, timeline, feed and matrix layouts load before the screen says the view is partial. Now `register.board_max_rows` (default 2000, 100 to 50000) in Settings > Security > Limits, read by the page from the new `GET /registers/limits` (any signed-in person, read only; the N-038 `GET /import-batches/limits` pattern). `ALL_CAP` stays as the default until the limits answer. Stacked on migration 2775.
