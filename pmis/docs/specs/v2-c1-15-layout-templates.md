# C1-15 — Layout additions: templates + print preview (migration 10322)

Combined proposal v2, wave 0. Depends on R1-4 (drill-down and the layout
settings panel); builds against its contract: layouts are settings-panel
edits, never drag-and-drop (ADR 0016 §7).

## Items covered

- Layout templates (narrow table / cards / chart).
- Print preview before saving a layout.

## Database (migration 10322)

- Settings key `reports.layouts` with guarded triggers, a strict write door
  (`admin_set_report_layouts`, System Admin + reason + If-Match + audit)
  and a lenient reader. Defaults: `shared_templates_enabled` true,
  `default_template` narrow_table, `print_simplified` false,
  `print_rows_limit` 500. The read door prefers
  `reports.config -> 'layouts'` when R1-2 lands.
- `report_layout_templates` (key, bilingual name, kind, JSON definition,
  scope personal/shared, owner, version, archived — never deleted) with the
  three built-ins seeded as shared system templates; RLS shows shared
  templates to everyone and personal ones to their owner.
- `report_layout_choices` (report_key → template_key + overrides).
- Doors: `report_layout_templates_json`,
  `report_layout_template_save` (shared scope needs
  `reports.manage_templates` or System Admin; built-ins need a System Admin;
  every save mints a new version and never changes reports that already use
  the template until they re-apply),
  `report_layout_template_archive`,
  `report_layout_apply` (needs `reports.edit` or System Admin),
  `report_layout_choice_get` (the choice, or the configured default).

## API (`pmis/apps/api/src/reports/report-layout-templates.*`)

- `GET/PUT /reports/layouts/settings` (If-Match).
- `GET /reports/layouts/templates`, `POST /reports/layouts/templates/:key`,
  `POST /reports/layouts/templates/:key/archive`.
- `GET /reports/layouts/:reportKey`, `POST /reports/layouts/:reportKey/apply`.
- `POST /reports/layouts/print-preview` — the pure A4 renderer
  (`report-layout-templates.ts`: same A4 layout as the PDF export, header /
  logo, footer, page numbers; warns on too-wide tables and on rows past the
  limit; read-only).
- Permissions: `reports.edit` and `reports.manage_templates` added to the
  `reports` module in `permissions/catalogue.ts`. No new notification kind
  (preview is read-only; saves are audited).

## Web

- `src/api/reportLayouts.ts` (react-query hooks),
  `src/components/ReportLayoutTemplates.tsx` (picker with miniature
  previews, apply, save-as-template, print preview) + test.

## Tests

- `pmis/apps/api/test/report-layout-templates.test.ts`: pure template
  application (order/hide) and preview rendering (A4, totals, page
  numbers, width/row warnings, cards) + HTTP (settings defaults, built-in
  list, apply + read-back, preview endpoint, save + archive a personal
  template).

## Notes / integration points

- The R1-4 settings panel is where the template picker lives; this PR
  ships the picker component for it.
- The PDF export itself reuses the existing export path; the preview
  guarantees the same A4 layout, it does not re-implement the exporter.
- Data-reset KEEP registration for the two new tables rides with R1-1's
  reset-list update (same family as saved views).
- OpenAPI entries ride with the schema-regeneration PR (#3817, held last);
  the endpoint contract is this document.
