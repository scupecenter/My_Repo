# PMO-10: export (site PDF package + bulk export)

Status: merged on main (#3866, migration 9630; settings registry 9959). The formats and the PDF engine already exist (see below); this item adds the PMO export package and the bulk-export rules on top of them.

## What it is

- **Site package**: one file per site, in the requested format — pdf, xlsx, docx or png — holding the site's records: the site's own row, its tasks and its registers.
- **Bulk export**: many sites at once (up to the settings limit), one package per site, zipped with a README that lists what each package holds and which sites were left out and why.
- **Separate from reports (PMO-09)**: PMO-09 produces the report data (content, dictionary, OData, scheduling); PMO-10 exports it (format and delivery). The two share one data contract and never duplicate it: the scope, the permissions and the filters are applied BEFORE aggregation, so the package holds exactly what the reports show the caller — the same rows, never more.

## Reused, not rebuilt

- The export formats of the Report Center: Excel, Word and Picture (`report-xlsx.ts`, `report-html.ts`, POST /reports/{key}/xlsx|docx|png) and the PDF engine (`PdfService.renderHtml`, Chromium on the server). This PR only adds `PdfService.renderPng` — the picture render the report formats use — because main did not have it yet.
- The Master export: its job table (`document_export_jobs` + `doc_job_create` / `doc_job_update`), its worker pattern (job context, progress, object storage, audit, mail notice), its export lock, its parts and columns (`MasterExportService.parts`), its register layout (in-export switches, personal columns left empty) and its task columns.
- The site pack of the Master export (one site, a zip of workbooks) is NOT duplicated: the PMO package is a different file (one package per site in the chosen format, built on the shared report data), and it leaves out the same parts (project-wide figures, milestones, dismantle).

## Formats and rules

| Format | Engine | Rule |
|---|---|---|
| pdf | PDF engine (`renderHtml`) | One A4 PDF per site: cover, contents, one section per part. Orientation from Settings > PMO exports (default portrait). |
| xlsx | Workbook (internal Excel engine) | One workbook per site: a Cover sheet and one sheet per part, the same rows as the PDF. Cells starting with `= + - @` are written as text. |
| docx | HTML Word document | One Word document per site: the same HTML as the PDF, saved as a `.doc` file. |
| png | PDF engine (`renderPng`) | One picture per site: the cover of the package as the engine renders it. Height 600 to 8000 px (cover plus one line per row). |

Rules: per-part row cap from settings (default 1500 rows per part; a cut section says so in the file, it never silently drops rows); bulk at most the settings limit of sites (default 50); a site the caller may not export, or that does not exist, is skipped and recorded — the job never fails for one site; when no site is exportable the start is refused with 403 `action_forbidden` (a requested part without the export grant is also 403; an unknown site is 404, and downloading a job that is not done is 409 `invalid_transition`, an expired one 410); the PDF and PNG formats need the PDF engine on the server (503 otherwise); every start is rate-limited (one export limit per minute, as the Master export) and idempotent (Idempotency-Key); the export lock applies to the starts and the download; start, completion and every download are audited; a finished file downloads for 7 days, owner only.

## Routes

- `GET /settings/pmo-exports`, `PUT /settings/pmo-exports` (reason, If-Match, audited; System Admin).
- `POST /pmo/exports/site-package` (202): `{ site_id, format?, parts? }`.
- `POST /pmo/exports/bulk` (202): `{ site_ids, format?, parts? }`.
- `GET /pmo/exports` (the caller's jobs, newest first), `GET /pmo/exports/:id/download` (owner only).
- Web: `PmoExportDialog` (opened from the PMO dashboard with the sites selected there — one site for a site package, several for bulk, none for the export-options mode), `pmoExports.ts` hooks, `pmoExports` strings in EN/AR.

## Settings (migration 9630, setting `pmo_exports`)

`default_format` (pdf), `pdf_orientation` (portrait), `site_row_cap` (1500, 100–5000), `bulk_max_sites` (50, 1–200), `include_cover` (true), `notify_on_done` (false: the owner gets a mail when a bulk export finishes). Changed only through `admin_save_pmo_export_settings` (reason, version, audit), read through `pmo_export_settings_json()`. The PMO type gates nothing here: every format and every setting is available in every type.

## Relations and links

- Sites: a package belongs to one site; a bulk export belongs to many. A site the caller cannot see is not exported (404 at start, skipped in bulk).
- Registers and tasks: the sections of a package. The rows come from the register list (`listRecords`, site filter, voided skipped) and the site task grid (`sites.tasks`) — the same read paths the screens and the reports use, with the same visibility and field rules.
- `document_export_jobs`: one row per export (scope.kind `pmo_export`, export_kind `site_package` or `bulk`), owner-only RLS, same as the Master export.
- Settings: `pmo_exports` (9630). Audit: `pmo_export.start`, `pmo_export.done`, `pmo_export.download`, `pmo_export_settings_update`.
- Links: the PMO dashboard opens the export dialog with the selected sites; the Exports list shows the caller's PMO exports with the download; a finished bulk export mails its owner a link to Exports (when the setting is on).

## Triggers

- None new on tables. The guarded-settings triggers (`b_settings_pmo_exports*`) protect the `pmo_exports` key, as every guarded setting has them.
- The bulk worker is the only background step: it runs after the 202 response, in the requester's own context, and updates the job row (`doc_job_update`) as each site finishes.

## Data contract (shared with PMO-09)

`PmoSitePackageData`: the site (id, code, region), `as_of`, `generated_at`, `generated_by`, and `sections[]` — one per part, each with `key`, `label_en`, `label_ar`, `columns[]` (`code`, `label_en`, `label_ar`), `rows[]`, `total` (rows actually exportable for the caller before the cap: voided/cancelled records and records outside the export regions are neither written nor counted) and `capped`. PMO-09 produces report data in this shape; PMO-10 renders it in the four formats.

## Tests

- `pmis/apps/api/test/pmo-exports.test.ts`: settings defaults, PUT validation (422), missing If-Match (428), stale version (412), audit row; site package validation (422/404), xlsx worker end-to-end (Cover + Site sheets, the site code on the cover), owner-only list and download (404 for another person); bulk validation (422/404), zip download (PK magic, two packages, one skipped site recorded).
- `pmis/apps/web/src/components/PmoExportDialog.test.tsx`: all four formats offered (pdf first), a site package starts in the chosen format and the download appears when the job is done.
- API tests need PostgreSQL and first run in CI; the PDF/PNG render needs the PDF engine on the server (the xlsx path is covered without it).

## Open points

- None. The seven routes are in `pmis/contracts/openapi.yaml` with the generated `pmis/apps/web/src/api/schema.d.ts`; migration 9630 landed with #3866.
