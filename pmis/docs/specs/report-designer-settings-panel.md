# Report layout designer as a settings panel (C1-5, migration 10280)

- **Item:** Full free-form designer (free text/image/free-position elements) — needs expansion.
- **Decision (rule 3 replacement):** ADR 0016 section 7 rejects a drag-and-drop report designer, and the
  proposal records that this item is not built before the owner amends that decision. What is built here is the
  compliant replacement: the **settings panel** from R1-4 — the same layout capability (text, image, logo, table,
  chart, header, footer elements in free positions and sizes, layers, A4 print layout) edited as a settings list,
  not by dragging. No drag-and-drop is implemented anywhere in this change.
- **Depends on:** R1-4 (settings panel for the report builder). The panel works on any report definition the
  builder already stores (a saved view); it adds the layout, it does not replace the builder.

## What it builds

- **Settings key `reports.designer`** (guarded key, migration 10280): `{"version", "enabled", "enabled_roles",
  "default_template", "templates"}`. OFF by default; enabled per role. One ready-made template is seeded:
  `executive-cover` (header + logo + table + footer). Changed only through `admin_set_reports_designer`
  (System Admin, reason, step-up, If-Match version, audit row `reports_designer_update`).
- **Table `report_layout_designs`:** one layout per report (`report_key`: a saved-view id or `register-<key>`), owned by
  its author (`owner_id`) or shared as the default (`owner_id` NULL, `is_shared`). `elements` JSON + `print_layout`
  JSON with the design, `version` +1 on every save. KEEP in `data_reset_plan` (a design is the author's own layout,
  like a saved view). Closed to every role except through the functions (`REVOKE ALL ... FROM PUBLIC`, grants to
  `pmis_definer` and `pmis_app`).
- **Elements:** kind `text | image | table | chart | header | logo | footer`; placement by numbered grid
  (`grid_row` 1–100, `grid_col` 1–12, `col_span`/`row_span` 1–12, `z_index` 0–100); `text` ≤ 4000 chars,
  image `src` ≤ 500 chars, table/chart `source` ≤ 120 chars; at most 200 elements. The database normalises
  missing placement to the element's position (row = its order, column 1, span 12). The API validates the same
  shape with zod before the call.
- **Print layout:** `page` A4/A3/Letter (default A4), `orientation` portrait/landscape, `margins_mm` 0–50
  (default 15). The shared A4 layout of ADR 0016 (header, logo, table, footer) is the layout every design prints
  with; the print preview is derived from the elements. Links to C1-15 (layout templates and print preview).
- **Functions:** `report_layout_designs_json(report_key)` (shared default + the caller's own design + designer settings),
  `report_layout_design_save(report_key, elements, print_layout, shared)` (own design, or the shared default for a System
  Admin only; audit `report_layout_design_save`), `report_layout_design_delete` (same rule; audit `report_layout_design_delete`),
  `reports_designer_json` / `admin_set_reports_designer` (the switch).
- **API:** `GET/PUT/DELETE /reports/designer/:reportKey`, `GET/PUT /reports/designer/settings`
  (`ReportDesignerController` + `ReportDesignerService`, openapi `ReportDesign*` schemas). `reports.design` is
  offered in the permission catalogue (`reports` module actions: view, export, design) so an admin can grant it;
  the shared default stays System Admin only in the database.
- **Web:** `/reports/designer/:reportKey` (`ReportDesignerPage`): the element list with add / remove / move-up /
  move-down buttons, per-element settings (text/source, grid, spans, z-index), print-layout panel, template picker,
  save own / save as shared default. Keyboard: every move and edit is a button or a field. Mobile (≤ 640 px):
  the layout is shown read-only, no free editing on small screens.
- **Audit:** layout changes are audit rows (`report_layout_design_save`, `report_layout_design_delete`); the switch change is
  `reports_designer_update` with before/after and a reason.
- **Roles and rights:** reading a design needs the report itself (a design never widens what anyone gets: running
  the report still re-checks the reader's export grant, regions and field rules). Saving the shared default is a
  System Admin only; a reader without the designer enabled sees the report without a layout editor.
- **Search:** designs are looked up by report key; templates are listed in the panel. No new search index.

## What it deliberately does not build

- No drag-and-drop (ADR 0016 §7 stays in force; amending it is the owner's decision, not this change).
- No free SQL, no external image fetch at render time (an image `src` is a stored reference; rendering uses only
  our own generated HTML, as ADR 0016 requires for the PDF path).
- No per-recipient copies (rejected in ADR 0016 §7).

## Tests

- `apps/api/test/report-designer-10280.test.ts`: migration == mirror, switch OFF by default, template seeded,
  table + unique indexes + versioning, element validation anchors, no `drag` anywhere, shared-default gate,
  audit rows, data-reset KEEP, function grants, generic names only.
- `apps/web/src/pages/ReportDesigner.test.tsx`: element list with grid position, up/down moves, save body,
  template apply, A4 print layout.
