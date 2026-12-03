# Document OCR suggestion (REG-PROP-7, contract 0.15.4094, no migration)

Stacked on the ENG-10..14 PR (#1552: entity locks, OCR). The gap (registers automation review 2026-12-02, item 7): the OCR text
of a scanned document should offer the document number and date instead of a person typing them. Suggestion only, and "reuse the
`scan` type and the rules of item 1" of that review: propose, never write; nothing seeded on.

## Shape
- `GET /documents/files/{id}/ocr-suggestion` (tag documents, view scope of the Documents screen, same region rule as a download).
  Reads the indexed or OCR text of a current file (`document_texts` status `done` or `ocr`, capped at 50k chars) and returns
  `suggestion.number[]` and `suggestion.date[]`: up to three candidates each, a labelled match (printed next to "Document No",
  "رقم المستند", "Date", "تاريخ", ...) first, then lower-scored guesses. Dates come back ISO; Arabic-Indic digits are normalised
  before reading. When the file's slot sits on a register record, `fields.number_fields` and `fields.date_fields` list the
  register's `scan` and `date` columns (code and both labels) the record form can offer the values for.
- The reading is pure (`doc-meta-suggest.ts`): no database, no file bytes; the caller passes the stored text. Conservative by
  design: a labelled match wins, impossible dates are refused, a date is never returned as a number.
- Nothing is stored, proposed as a record change, or filled: the person confirms or types over the suggestion. Off needs no
  setting: where no text exists yet (`text_status` null, `empty`, `failed`, `ocr_none`, ...) the answer is `suggestion: null`.

## Edges
- A file the caller cannot see is a 404 (same as download). No audit row: a read that stores nothing.
- No new table, migration, permission key, grant or role change. The OCR itself stays as ENG-14 ships it (off by default,
  `documents.ocr` setting); this only reads what the index already holds, so it also serves plain indexed PDF/DOCX text.
- Web: every current file line of a document slot (record Documents section, task slots) has a "Suggest number and date" button (`DocMetaSuggest.tsx`, in `DocSlots.tsx`). It lists the candidates with the names of the register's scan and date columns; each value is a button that copies it for the person to paste into the column. Nothing is filled by the screen either. EN/AR strings under `docMeta`.

Validated: `apps/web/src/components/DocMetaSuggest.test.tsx` (offer, columns, no text, error) and `apps/api/test/doc-meta-suggest.test.ts` (pure): labelled English and Arabic reads, Arabic-Indic digits, month names
in both languages, day-first dates and two-digit years, candidate caps, impossible dates refused, a date never read as a number.
