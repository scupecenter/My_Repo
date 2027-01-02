# OCR of scanned documents behind a System Admin switch (N-090)

## Covered
- OCR extraction of text from scanned documents (migration 0892), with bundled Arabic and English tesseract language data.
- A Document search index settings screen; search reads the extracted text.
- The feature sits behind a System Admin switch and is off by default.

## Excluded
- No permission or role change; no deployment.

## Connections checked
- Settings persistence; i18n EN/AR; the document search index; bundled language data verified by tests.

## Docs
- This spec; Arabic changelog fragment `2026-12-04-ocr-scanned-documents.md`.

## Registers adjusted
- None.

## Rollout
- Migration 0892 with its db/sql mirror, additive only. Ships off by default behind the System Admin switch. Not run locally; CI is the first run.

## Options (migration 1471, contract 0.15.1471)
- The setting `documents.ocr_options` (own version, If-Match) holds langs (ara, eng, ara+eng, eng+ara), max_pages 1-100 (default 20), max_mb 1-100 (default 15) and batch 1-20 (default 20). `PUT /admin/document-search-index/ocr-options` saves it (System Admin, reason, audited `document_ocr_options_update`). The switch `documents.ocr_enabled` and `admin_save_document_ocr` are unchanged.
- `document_ocr_pending` applies the size cap and matches images and PDFs by name too; svg, gif and webp are never read and `ocr_at` still stops a second read.
- Each recognize call has a 60 s limit; after a timeout the worker is replaced.
