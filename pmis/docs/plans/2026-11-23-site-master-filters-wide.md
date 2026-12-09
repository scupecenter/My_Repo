# Site Master: unified filter, wide view, direct editing (progress)

Status (checked against main 2026-12-09): 5 of 6 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Visual review in the browser, EN and AR, light and dark: human check, no record


Status (checked against main 2026-12-04): built, code found: `ChoiceList` and `list_parent_mismatch` in code, `apps/api/src/site-master/site-master-columns-sql.ts`.

Owner request (2026-11-22/23): Site Master and its sub-menus show everything required, with direct editing and full filtering. PRs merge in this order.

| # | PR | Content | Status |
|---|----|---------|--------|
| 1 | #183 | Unified "+ Filter" dropdown with AND/OR. Contract 0.15.45, migration 0137, CHANGELOG 183. | Merged |
| 2 | #184 | Wide view (layout=wide) with inline typed editors. Contract 0.15.48, CHANGELOG 184. | Merged |
| 3 | #185 | Saved views for site360-* and dashboard; server value search beyond 500 values. Contract 0.15.49, migration 0138, CHANGELOG 185. | Open |
| 4 | #186 | Bulk edit, row filters, dependent lists in the UI, e2e. Contract 0.15.50, CHANGELOG 186. | Merged |
| 5 | next (branch agent/site-master-finish, stacked on #185) | Dependent lists enforced on save (422 `list_parent_mismatch`); bulk edit can clear a value; the AND/OR builder uses the server value search (shared `ChoiceList`). Contract 0.15.51, no migration, CHANGELOG 187. | Ready for CI |

Remaining human check: a visual review of Site Master (wide view, bulk edit dialog with "Clear the value", AND/OR builder on a long list) in the browser, in English and Arabic, light and dark.

Rules: tests run on CI; one PR handed over at a time after green CI and a clean merge state; branches deleted after merge.

Next work (site page tabs, register views, Settings clean-up, stuck screens, Documents hub, daily plan): see `2026-11-23-next-ui-cleanup.md`.

## Done (verified 2026-12-09)

- PR 1 Unified + Filter dropdown, AND/OR (migration 0137): web components/ChoiceList.tsx; migration 0137
- PR 2 Wide view with inline typed editors: api site-master/site-master-columns-sql.ts
- PR 3 Saved views for site360 and dashboard; value search past 500 (migration 0138): migration 0138_saved_views_site360_dashboard
- PR 4 Bulk edit, row filters, dependent lists in UI, e2e: merged per plan; web pages
- PR 5 Dependent lists enforced on save (422 list_parent_mismatch), bulk clear, shared ChoiceList: api/test/task-list-parent.test.ts; components/ChoiceList.tsx
