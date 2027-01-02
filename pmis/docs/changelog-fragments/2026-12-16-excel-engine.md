- Excel engine: one internal .xlsx reader and writer (`apps/api/src/excel`) for templates, import, export and
  reports, with no external spreadsheet library (fflate is compression only). The writer carries a very-hidden
  identity sheet and custom properties, workbook structure and sheet protection by default, drop-down lists
  from settings values on a very-hidden lists sheet, full styles and number formats, dates, Arabic and
  right-to-left sheets, merges, filter, print setup, rich text and hyperlinks; text is never written as a
  formula. The reader is values only: formulas, macros, embedded objects, external links and unknown parts or
  elements are refused, with the legacy Master comparison as the one explicit exception. The legacy Master
  reader now delegates to the engine in its old shape. The previous library stays until every caller moves.
- Excel surfaces and relations (item 9): the 15 template, import, export and report source surfaces are
  registered once (`apps/api/src/excel/excel-surfaces.ts`) with their settings, permission, storage and
  audit relations, and every one passes through the Excel gateway (`excel-gateway.ts`) alone — the only
  module importing the previous library until each surface moves to the engine. A source-tree guard test
  refuses any parallel path.
- Excel security settings completed (item 8): compatible older template versions accepted within the configured lag when header checksum and field set are identical, file-size and uncompressed limits enforced from the settings on every upload, audit switches and retention wired to the artefact log and the daily purge, EN/AR settings screen fields.
- Excel engine unification (items 9/10): one engine only. The parallel second engine was deleted and
  the gateway, all 15 registered surfaces and the isolated reader process now build and read through
  the one internal engine's workbook model (buffered and streaming); no source file imports the
  previous spreadsheet library. Formula cells are reported per cell to the import surfaces, never
  evaluated and never written back; a generated workbook reopens with its styles, validations,
  protection and identity intact.

- EXCEL-07 (decision 335, migration 10920): the Excel download rate limit is now an Excel setting (`download_rate_limit_per_minute`, default 10, 0 = no limit) on Settings > Data > Imports > Excel security, governing template downloads and xlsx exports; non-Excel exports keep the operational limit.
- Excel reader migration complete (EXCEL-ROOT-03): the client-setup migration parse reads strictly
  through the internal reader (formulas and unknown parts refuse the file; legacy comparison stays
  Master-only), the gateway load enforces the Excel security settings bounds on every read, a
  formula in a generated workbook refuses at load, and no import surface uses a formula cell's
  cached value.
