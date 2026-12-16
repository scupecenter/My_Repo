# Excel engine: one internal reader and writer for every workbook

## Where it lives

`apps/api/src/excel/excel-engine.ts` is the one spreadsheet engine of the product. It writes and reads
`.xlsx` (OOXML) workbooks for templates, import, export and reports with no external spreadsheet library;
`fflate` is used for zip compression only and every XML part is built and parsed in the engine. It grows out
of the partial internal OOXML reader the legacy Master import already used: `master-import/ooxml-reader.ts`
keeps its old shape for that import and delegates the reading to the engine.

The previous library stays in the product until every caller has moved to the engine and the move is proven;
nothing is removed in this step.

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
- **Formulas are refused, never evaluated.** A formula cell raises `formula_not_allowed`. The one explicit
  exception is `legacyMasterCompare`, used only by the legacy Master import: a formula cell is reported with
  the value the file cached for it, flagged as a formula, compared and never written, and the inert parts a
  real Master carries (tables, drawings, media, charts, comments) are tolerated.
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
