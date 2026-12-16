# Excel engine: one internal reader and writer for every workbook

## Where it lives

`apps/api/src/excel/excel-engine.ts` is the one spreadsheet engine of the product. It writes and reads
`.xlsx` (OOXML) workbooks for templates, import, export and reports with no external spreadsheet library;
`fflate` is used for zip compression only and every XML part is built and parsed in the engine. It grows out
of the partial internal OOXML reader the legacy Master import already used: `master-import/ooxml-reader.ts`
keeps its old shape for that import and delegates the reading to the engine.

Every caller has moved to the engine: the gateway below is backed by this engine alone, the parallel
second engine was deleted, and no source file imports the previous spreadsheet library. The library
remains only as a test witness and a package dependency until the removal step deletes it.

## Writer

`writeExcelWorkbook(input)` returns the workbook bytes, deterministic for the same input and created/modified
stamps.

- **Identity, very hidden.** Identity entries (for example a template id and version) are written to a
  very-hidden `_identity` sheet and to the custom document properties, with hidden defined names, so a
  returned workbook can be recognised and checked. This is tamper-evident, not encryption.
- **Protection by default.** The workbook structure is protected (sheets cannot be added, moved, renamed or
  unhidden) and every sheet is protected; a sheet opts out only explicitly. Locked cells are the default, so
  a template unlocks exactly its input cells. An optional password is hashed with the spreadsheet
  SHA-512 salt-and-spin scheme and never written in plain text.
- **Lists from settings.** A list validation takes its values (typically read from settings) and the engine
  writes them to a very-hidden `_lists` sheet and references them, so long or Arabic lists work the same as
  short ones. Whole, decimal, date, time and text-length validations carry bounds, prompts and errors.
- **Full formatting.** Fonts (including Arabic complex-script typeface and charset), fills, borders,
  alignment with reading order, number formats, dates as real date cells, merged cells, auto-filter, freeze
  panes, column widths and row heights, hidden and outlined rows and columns, tab colours, conditional
  formatting, rich text runs and hyperlinks (external http/https/mailto/tel and internal locations only).
- **Arabic and direction.** Right-to-left sheet views, right-to-left reading order per cell, Arabic text in
  values, lists and rich text.
- **Print.** Orientation, paper size, fit-to-page, scale, print area, repeating title rows and columns,
  margins, headers and footers, manual page breaks.
- **Text is never a formula.** A string cell is always written as text, so a value starting with `=` stays
  text. Invalid input (bad sheet name, overlapping merges, non-finite numbers, disallowed hyperlinks) is
  refused instead of writing a broken workbook.
- **Large exports.** Rows may be any iterable and `stringMode: 'inline'` keeps text in the sheet instead of
  the shared-strings part.

## Reader

`readExcelWorkbook(buffer, options)` reads values only.

- The package guard runs first: macros, embedded objects, external links and zip bombs are refused before
  parsing. Prefixed SpreadsheetML from other programs is normalised and guarded again.
- **Formulas are refused, never evaluated.** A formula cell raises `formula_not_allowed`. Two explicit
  reporting modes never evaluate either: `legacyMasterCompare` (the legacy Master import) reports a formula
  cell with its cached value, flagged, compared and never written, tolerating the inert parts a real Master
  carries; `reportFormulas` (the gateway load) reports formula cells the same way so each import surface
  refuses them per cell with its own reason. Writing a formula cell back is refused.
- **Unknown is refused.** Any package part or sheet element the engine does not know, a document type
  declaration, an external relationship, a disallowed hyperlink scheme, or a custom validation raises an
  error naming the part or element. Known inert parts a spreadsheet program adds on save (theme, thumbnail,
  printer settings, calc chain) are allowed because they carry no cell content and run nothing.
- Values come back typed: text (with rich-text runs), numbers, booleans, dates as `Date` objects from
  date-formatted serials (1900 and 1904 systems), error values flagged, hyperlinks resolved, and the sheet
  state, merges, filter, freeze, direction, tab colour, protection, validations and print setup reported.
  The identity entries and core document properties are read back too.
- Limits are explicit: `maxRow`, `maxCol` and `maxCells` bound the read, and only the wanted sheets are
  parsed when `sheets` is given.

## Proof

`test/excel-engine.test.ts` covers the writer, the reader, the refusals and the legacy Master shape, plus a
golden hash of a complete template workbook. While the previous library is still present it is used in the
tests only, as an independent witness in both directions: it reads what the engine writes with the same
values and features, and the engine reads what it writes.

## Relations: what sits above and below the engine

The engine is a pure workbook reader/writer: it reads no settings, checks no permission, stores
nothing and writes no audit row. Those foundations are enforced by the surfaces above it, and the
engine only receives their decisions as inputs (limits, list values, identity entries, protection).
No table, permission key or setting is created by the engine itself.

**Above the engine (callers).** Templates build and sign workbooks through the template service
(register, stream and master templates, structure sheet, company, daily-plan and record templates);
import reads them back through the one import runner and its profiles (template import, the legacy
Master import, the client-setup migration profile, staff registry, structure proposals); the export
door kinds produce workbooks for the Master, weekly and site packs, audit and security logs,
dashboard, daily plan and import error reports. The Report Center export kind is still marked
`remaining` in the export registry, so report workbooks are not yet produced through the door.

**Below the engine (foundations the callers enforce).** Settings: the guarded
`imports.excel_security` shape (limits, signed-template acceptance, worker isolation, virus scan,
rate limit, retention, audit switches, compatible-template-version acceptance) and the `engines` import/export switches. The file-size limit is enforced from the setting at the upload interceptor and in the guard, the uncompressed budget from the setting in the guard (an environment value no longer widens either), a compatible older template version (identical header checksum and field set, within `compatible_version_lag`) is accepted by the import runner, the audit switches govern its artefact log rows, and `retention_days` purges those rows in the daily job (`excel_retention_purge`); settings changes are audited and the process cache re-reads the setting every 30 seconds. Permissions: each
surface keeps its own rule (template view/edit by region, settings admin for the Excel security
settings, the export module and owner rule per export kind, the report rights on every run).
Storage: template definitions and versions, import batches and staged uploads, client import runs
and rows, and export jobs in `document_export_jobs` with the file in encrypted object storage under
its expiry. Audit: template downloads, import rejections and successes (with scan and identity
status), error-report reads, export start/completion/download and every settings change.

**Order on upload.** Permission first, then the upload gate (per-person rate limit and the existing
virus scanner), the package guard (part allowlist and limits), the isolated worker probe, the
engine's values-only read, signed template identity verification, and only then the import profile
parses and applies rows. **Order on download.** Permission and region, settings and list values,
the engine write (identity, protection, validations), the audit row, then storage and delivery
under the kind's expiry rule. The engine's `_identity` sheet is generic workbook identity; the
signed template identity issued and verified by the import security layer is a separate check and
neither replaces the other.

**On the engine.** The template builder and structure sheet, the import runner and the isolated
reader process, staff registry, structure proposals, Master error report, dashboard, daily plan,
weekly pack, activity workbook and the streaming Master layout writer all build and read through
the gateway's engine model (`ExcelWorkbookModel` / `ExcelStreamWorkbookModel` in the same file:
the imperative face of the one engine, serialised by the writer above and parsed by the reader
above, styles included so a generated workbook can be reopened and extended). Open carriers for
Report Center formats, the documents grid and library output must register as surfaces and use
the same gateway; they may not add a workbook writer of their own.

## Surfaces and relations (item 9)

Every template, import, export and report surface passes through the Excel gateway
(`apps/api/src/excel/excel-gateway.ts`) alone; there is no parallel path and no second engine.
The gateway is backed by the engine above and no source file imports the previous spreadsheet
library. The 15 source surfaces are named once in `apps/api/src/excel/excel-surfaces.ts` with
their relations: the guarded `imports.excel_security` setting (migration 10910) bounds every read
and decides audit switches, the registry module/action is checked through the permissions engine,
produced or staged workbooks are kept in object storage under the registry prefix (encrypted and
scanned by ProtectedStorage), and outcomes are audited through the one `log_audit_write` door with
size and SHA-256, never content. `test/excel-surfaces.test.ts` scans the source tree and fails on
any import of the old library anywhere, any parallel engine, or any registered surface that is
not linked to the gateway or the engine, and proves the real cycle through the gateway: build,
protect, validate, reopen, fill, read back, plus the streaming writer.

## Reader migration complete (EXCEL-ROOT-03)

Every reading surface parses through the one internal reader: the import runner profiles, the
template, staff and structure imports, the weekly pack reopening its generated base, the
client-setup migration parse (strict values-only; the legacy Master comparison mode is for the
Master import alone), and the isolated worker probe. The gateway load enforces the Excel security
settings bounds on top of the package guard, an uploaded formula cell is reported for the
importer's per-cell refusal with its cached value never used by any surface, and a formula in a
generated workbook refuses the file at load. `test/excel-reader-surfaces.test.ts` proves each
reading surface, the attacked-file refusals and the settings bounds.
