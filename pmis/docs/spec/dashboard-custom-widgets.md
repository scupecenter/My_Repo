# Dashboard: Add-widget picker and custom metric widget

Status: built in this PR (contract 0.15.594). Product: Telecom Site Delivery Workspace.
Non-AI, additive, reuse only.

## What it does
1. Settings > Dashboard gets an "Add widget" dropdown per tab. It lists every card of the existing card catalogue that is not yet shown or hidden on that tab, plus "Custom metric...". Choosing a catalogue card adds it to the tab layout. No second catalogue: the list is `dashboard_settings_catalogue() -> 'cards'` minus the tab's `order` and `hidden`.
2. A custom metric widget is a card the admin defines from any register: record type (register), a filter (the same AND/OR tree and field whitelist as saved views), a measure, and an optional chart. It shows counts, shares or average days on the dashboard.
   - Measures: `count` (records matching), `share` (matching over all records of the register in the viewer's scope, as a percentage), `avg_days` (average of date B minus date A over matching records that have both dates; the two date fields are chosen from the register's date filter fields).
   - Chart: `none` (a number), `bar` (by state) or `donut` (by state). Grouping reuses the register `state` field.
3. A custom widget gets a card code `custom_<n>` and joins the card catalogue, so show/hide/order in Settings > Dashboard and the per-user layouts (draft PR #577) work for it with no further change.

## Reuse (checked in the repo)
- Read engine: `FilterCatalogService.compile('register-<key>', { filter })` returns the WHERE and JOINs over `register_records r` and `sites s`; hidden fields are stripped for the reader. The count query is the one the register list uses (`registers.service.ts`): scope `r.register_key = key`, region visibility (`r.is_global OR r.region_id = ANY(regions)`), latest version only.
- Permissions: the dashboard view right plus the register module's view right and region scope. No grant is widened. A viewer without the register sees no value (the card shows a note).
- Catalogue: `dashboard_settings_catalogue()` is patched by text (idempotent), never replaced; `admin_save_dashboard_settings` and the per-user validator already read it.
- Storage: one setting `dashboard.custom_widgets` (JSON list with a version), written by a guarded function (admin.settings, reason, If-Match, audit row), like the other dashboard settings. No new table.

## Limits and choices
- At most 30 custom widgets; names EN and AR 1 to 80 characters; the filter tree is validated against the register's whitelist on save (a field the register no longer has is refused).
- Percentages are rounded to one decimal; `avg_days` to one decimal; empty data shows a dash, never zero.
- Migration 0886 and db/sql 886 (additive: one setting row, one reader, one writer, one catalogue patch).

## Endpoints
- `GET /dashboard/custom-widgets/{code}`: the value (and the state breakdown for bar and donut) for the caller.
- `GET /settings/dashboard/custom-widgets`, `PUT /settings/dashboard/custom-widgets` (If-Match, reason).

## Out of scope
AI suggestions, new data sources outside registers, cross-register joins.

## As built
- Settings > Dashboard: each tab has an Add widget list (cards the tab hides, and Custom metric...). A panel lists the custom widgets with Remove. Saving needs a reason (audited `custom_widgets_update`).
- A new widget appears on every tab until hidden there, like any new card.
- The card shows the number, the matching and total counts, and a bar or donut by state when chosen. If the register is off, the viewer has no access or a date field is hidden, the card says so.
- Tests: `apps/api/test/custom-widgets.test.ts`, `apps/web/src/pages/dashboardCustomWidgets.test.tsx`.

## Widget library (R2-5)

Settings, Dashboard, Custom metric now offers a widget kind picker (`pages/settings/widgetLibrary.ts`): number (count, share, average days), bar and donut by state. Every kind is a measure and chart pair read by the same evaluator (`CustomWidgetsService.value()`). The filter can be filled from a saved view of the register (a copy, not a link). A new kind is one registry entry plus its label. No migration, no contract change.
