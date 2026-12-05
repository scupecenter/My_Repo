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
