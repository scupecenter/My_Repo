- Excel engine: one internal .xlsx reader and writer (`apps/api/src/excel`) for templates, import, export and
  reports, with no external spreadsheet library (fflate is compression only). The writer carries a very-hidden
  identity sheet and custom properties, workbook structure and sheet protection by default, drop-down lists
  from settings values on a very-hidden lists sheet, full styles and number formats, dates, Arabic and
  right-to-left sheets, merges, filter, print setup, rich text and hyperlinks; text is never written as a
  formula. The reader is values only: formulas, macros, embedded objects, external links and unknown parts or
  elements are refused, with the legacy Master comparison as the one explicit exception. The legacy Master
  reader now delegates to the engine in its old shape. The previous library stays until every caller moves.
