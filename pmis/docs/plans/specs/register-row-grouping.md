# Register grid row grouping (XL-7): collapsible groups with subtotals

Status (checked against main 2026-12-09): 5 of 37 points executed, 32 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Settings switch `ui.features.grid_groups` (migration 1411) — absent on main (was open in #1521, #1523 and #1844).
- `GET /registers/:key/records/groups` route and its contract — absent on main.
- Per-device collapse ids `reg-group:<key>` — absent on main.
- Multi-level groups saved with the view (migration 0992, was open in #1063) — not on main.
- The grouped grid render, Layout panel "Group by / Then by" controls, caps and 422 rules, saved-view `columns.group`/`grp` handling and the remaining new behaviour of sections 3.1 to 3.3 — unexecuted; all new behaviour in this spec is open.

Carrier check (2026-12-04, against main and open PR heads): migration 992 (multi-level groups saved with the view) is open in #1063; migration 1411 (grid_groups) is open in #1521, #1523 and #1844. Not on main.

Scope: Ahmed's option "ب" (relayed 2026-12-01): row grouping on the register grid, collapsible groups, a subtotal line per group.
Spec first; build in small draft batches after review. Nothing here changes permissions, visibility or stored record data.

## 1. What exists today (audit, live files)

| Piece | Where | State |
| --- | --- | --- |
| Group-by with fold, count, numeric subtotals on `StandardTable` screens | `StandardTable.tsx` (TA-2, #930), multi-level "Group by / Then by" saved as `columns.group` (#1063, migration 0992), `GroupBy.tsx` for other lists (#1169) | Open draft PRs, not on main. Client-side over the rows the table holds. |
| `GroupBands` | `TableStandard.tsx`, used by Sites.tsx (W8 item 2) | On main. Section/group header bands above the column headers. Display only, not row grouping. |
| `GroupSummary` + `display.groupbar` | `GroupSummary.tsx`, `LayoutPanel.tsx` (`display-groupbar`, shown when `grouped` is passed), `tablePrefs.ts` | On main. A status-distribution bar on a group header. Used by My Work and the Register **board**. |
| Register board grouping, swimlane, pivot | `RegisterViews.tsx` | On main. Board groups by a field or state; the pivot is its own view. Not a grid. |
| Register grid | `pages/Register.tsx` (`RegisterGrid` + `HeaderRow`) | No row grouping. It does not use `StandardTable`. |
| Server | `registers.service.ts`: `listConds` (permitted + filtered scope), `columnValueSql` (sort/checklist whitelist), `columnValues` (distinct values + counts), `recordTotals` (count/sum/avg per number field) | No group aggregate. `columnValues` and `recordTotals` are the two halves of what a group header needs. |
| Totals row | `useRegisterTotals`, grid-excel b3 | Grand totals over the whole filtered scope, server-side. |
| Saved views | `saved-views.service.ts`, `Register.tsx` | Keep layout, board grouping, swimlane. No grid grouping. |

**Conclusion.** The register grid is the only list-like surface with no row grouping, and the loaded page (100 rows, server-sorted, "Load more") makes a client-side group wrong: counts and sums would cover the loaded rows only. So XL-7 is a server-side group aggregate plus a grouped rendering of the existing grid. It reuses `columnValueSql`, `listConds`, `GroupSummary`, `display.groupbar`, the Layout panel and the saved-view `columns.group` shape. It does not touch the StandardTable grouping (#930, #1063), the board, the pivot or GroupBands.

## 2. Benchmark (public help pages, 2026-12-01)

- **Monday**: group by any column; groups collapse; column summary (sum, average, status distribution) shown per group. Source: support.monday.com "Group your board by anything", "The basics of columns".
- **ClickUp**: Group by menu on every plan; List/Table calculations at the bottom of a group; per-group calculation is an open feature request, collapse in Table view is also a request. Sources: help.clickup.com "Use grouping in views", "Calculate columns in List and Table view", feedback.clickup.com "Calculation per Groups".
- **Linear**: Display options group (and sub-group) issues; groups collapse; counts on the header; display option to show empty groups. Source: linear.app/docs/display-options and changelog.
- **Jira**: list view grouping is per person, persists while navigating, no subtotals in the standard list. Source: support.atlassian.com "Organize the list view".

Takeaways used here: group header always shows the count; numeric subtotals on the header (Monday, ClickUp); collapse per person; grouping persists with the view; a per-group subtotal is the thing others lack or ask for.

## 3. Design

### 3.1 Server (read-only, same scope as the list)

`GET /registers/:key/records/groups?by=<col>[&then=<col>]&cols=a,b` plus the list's own filters (`listConds`), so the groups are computed over the permitted + filtered rows, before pagination.

- `by`/`then`: one or two columns, whitelist = `columnValueSql` (the sort/checklist whitelist: single-value text, number, date, list fields and system columns `site_code`, `state`, `record_type`, `created_at`, `updated_at`). Anything else, or a field the caller cannot read, is 422 `validation_failed`.
- `cols`: number fields, same whitelist as `recordTotals`, up to 20.
- Response: `groups: [{ value | null, count, cols: { <code>: { count, sum, avg } }, children?: [...] }]`, ordered by value (ICU collation for text, by value for numbers and dates), blanks last, capped at 200 groups per level with a `more` flag. Dates group by day; a `bucket=month` option is a later follow-up.
- Opening a group loads its rows with the **existing** list endpoint plus one equality condition on the existing advanced filter (`adv`), exactly like the checklist filter (S2): no new list param, paging "Load more" per group, same sort inside the group.
- One SQL `GROUP BY`; no new table, grant or right. A group header shows a count and sums only over rows the caller may already read.

### 3.2 Web

- Layout panel: "Group by" and "Then by" selects (the columns of the whitelist the caller can see) and the existing `display.groupbar` checkbox. Passing `grouped` to LayoutPanel already shows it.
- Grouped render: a header row per group (chevron, value, count, subtotals under their columns, optional `GroupSummary` bar when grouped by `state`); the group's rows load when expanded. Collapse state is per device (`localStorage` key `reg-group:<key>`), like TA-2's `tbl-group:<screen>`. "Collapse all / Expand all" in the Layout panel.
- Interactions:
  - **Sort**: the header sort applies inside each group; group order follows the group column's own order.
  - **Totals row**: stays the grand total over the whole filtered scope; the group subtotals add up to it (a test checks this).
  - **Column filter / checklist**: narrow the groups (empty groups disappear); the group chip shows in the filter summary.
  - **Selection, range copy/paste/fill**: ranges stay inside one expanded group; no cross-group ranges (same limit as the "no cross-page ranges" rule). Group headers are not selectable cells.
  - **Edit, bulk actions, export**: unchanged; export keeps the filtered rows in the current sort, with the group column first when grouped.
  - **Board and pivot layouts**: unchanged, excluded. The group controls show only in the grid layout.
- Saved views: the view stores `columns.group` in the **same shape as #1063** (`string[]`, max 2 levels). If #1063 merges first this is a reuse; if not, the register view schema gets the same optional key and the two PRs union cleanly. Collapse state is not saved with the view (per device). The saved-view strip (`sv_strip`-style) drops a grouping column the reader cannot see, so a shared view never reveals a hidden column's values; the view still loads ungrouped.
- EN/AR with RTL; chevron and header controls use logical insets; every icon button has tip + aria-label; Arabic strings with English keys.

### 3.3 Settings and rollout

- One `ui.features` section `grid_groups` { `enabled` } in Settings > Screens > Tables, **default off** (migration 1411, in-place seed/validate patch like 1373). Off removes the Layout panel controls and the web never calls the endpoint. A saved `columns.group` on a view is ignored while off.
- Per-device choices (collapse state) stay in the Layout panel/browser; the global switch needs reason + If-Match + audit like every interface setting.
- Applies to every register grid at once (one page component covers built-in, custom and embedded registers).

### 3.4 Security notes

- No new read right, no permission or visibility change, no change to row-level security. Every aggregate runs in `listConds` (register read right + region scope); a column the caller cannot read is not groupable.
- The endpoint is GET-only, rate-limited like `columns/:col/values`, capped (2 levels, 200 groups, 20 sum columns), with 422 on any invalid parameter.
- Group values are never cached across users.

## 4. Excluded and follow-ups

- Excluded: StandardTable grouping (#930, #1063) and `GroupBy.tsx` (#1169), Site Master `GroupBands`, board/swimlane/pivot, drag-to-group, nested more than 2 levels, date buckets (month/week), custom aggregate functions (min/max/median), editing a group header, group-level bulk actions.
- Follow-ups: date buckets; subtotal in export; unify the register grid onto `StandardTable` (the follow-up #1063's Rollout names) which would retire the register-specific header.

## 5. Batches (small, stacked draft PRs)

1. **g1** API `records/groups` + contract 0.15.1411 + API tests (scope, whitelist 422, sums match `recordTotals`, blanks, caps, region scope).
2. **g2** Migration 1411 (`grid_groups`), Settings switch, Layout panel controls, grouped grid render, per-device collapse, vitest + Playwright EN/AR.
3. **g3** Saved views `columns.group` + sv_strip drop + customer doc + docs.

Migration range 1411-1414 and contract numbers 0.15.1411+ re-scanned across all remote tips before each push. Collides with nothing in `feat/calc-columns-e2` (#1514) or `feat/grid-excel-c3` (#1477): g1 touches `registers.service.ts`/controller (new methods only), g2 the Layout panel and Register.tsx grid body; rebase onto the chain when it merges.

## 6. As built (g1 #1517, g2 #1521, g3 #1523) and where it differs from the sections above

- **Rows**: the grouped list is the existing list, sorted by the group keys first (server sort), with a header drawn where the group changes. Group rows are not loaded through a per-group equality filter (section 3.1); selection, bulk actions, inline edit and export keep working on the same rows. Groups the loaded rows have not reached yet show as folded headers (count and subtotals come from `records/groups`); unfolding one loads pages until its rows appear.
- **Keys**: `grp` in the URL (up to 2 keys), list layout. UI group columns are text, list and date fields and site, type and state (numbers and timestamps are left out because their cell text can differ from the server's group value); the endpoint still accepts number fields.
- **Settings**: `ui.features.grid_groups` {`enabled`}, default off (migration 1411, contract 0.15.1413; 0.15.1411 is the endpoint; 0.15.1412 is used on `feat/calc-columns-contract`). The migration issues no owner, revoke or grant statement.
- **`GroupSummary` / `display.groupbar`** is not used: its status bar counts the loaded rows only, which section 3.2 rules out.
- **Range selection, copy, paste and fill-down** work inside one group (shift-click extends only within the group; a fold or a change of the group keys ends the selection), as section 3.2 says.
- **Saved views**: the view carries `grp` like the other layout keys (the server stores view filters as an opaque object, so no migration or contract change). A column the reader cannot see is not in their field list, so the grouping falls away on their side; the endpoint answers 422 for such a column.

## Done (verified 2026-12-09)

- `GroupSummary` component — on main.
- `display.groupbar` in the Layout panel — on main.
- `GroupBands` (`TableStandard.tsx`, used by Sites.tsx) — on main.
- The remaining executed points are the other "what exists today" rows of section 1 (register board grouping, server `columnValues`/`recordTotals`, totals row, saved views), which predate this spec.
