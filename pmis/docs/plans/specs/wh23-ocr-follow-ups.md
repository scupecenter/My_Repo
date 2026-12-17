# WH-23 OCR follow-ups (ENG-14)

Status: spec only. Consolidated proposals item 23/30. No code, no migration and no contract change in this slice; it records the decided scope and the two production flags.

## What the row asks
Follow-ups on OCR for documents: OCR of images, and a suggested document number and date read from the scan. The row also carries two flags for the owner rather than proposals: the production image needs tesseract with the ara and eng language data plus poppler-utils, and ENG-14 swaps the trigram index predicate (an index swap on an existing table, `document_texts`).

## Decided scope
- **Trigram index swap: spec only here, already coded in #1552 (migration 1471).** The search index on `document_texts` (`document_texts_trgm`) is a partial trigram GIN index. Widening searchable statuses from `done` to `done` and `ocr` cannot be done in place: PostgreSQL has no `ALTER INDEX` for a predicate change.
- **EXPLICIT DROP FLAG:** the swap in migration 1471 runs `DROP INDEX IF EXISTS document_texts_trgm` and then recreates the same index with the predicate `WHERE status IN ('done', 'ocr')`. The DROP is deliberate and visible, not a side effect. Between the drop and the create, document-text search falls back to sequential scans; the recreate cost is bounded by the size of `document_texts`, so the migration should run in a normal deploy window and not while search traffic is at its peak. The statement is idempotent (`IF EXISTS` / `IF NOT EXISTS`) and the swap is additive in behaviour: everything searchable before stays searchable.
- **WAIT: image OCR and the suggested document number/date.** These wait until Arabic OCR quality is measured on real scans of the project's documents. Nothing for them is built: no image-file OCR beyond the scanned-PDF path of #1552, no number or date parsing, no suggestion UI on the document slot. The measurement comes first; a follow-up proposal decides what the suggestion flow looks like.
- **Production flags (for the owner, not proposals):** the production image must ship tesseract with the `ara` and `eng` traineddata and poppler-utils before OCR can be switched on; without them `documents.ocr` stays off. Recorded here so the flag is not lost.

## Connections
- #1552 (ENG-10/ENG-14): migration 1471 adds the `ocr` and `ocr_none` statuses, performs the index swap above, and adds the guarded `documents.ocr` setting; its own spec is `docs/plans/2026-12-01-eng10-eng14-spec.md`.
- #704 and #819: earlier OCR and OCR-search branches (N-090); superseded reading is a final-review call, not this spec's.
- #1583: derived dates on registers; unrelated to reading dates from scans, listed only so the two "dates" work items are not confused.

## Out of scope
All code. Image OCR, suggested doc number/date, OCR quality measurement tooling, and any change to #1552's migration.
