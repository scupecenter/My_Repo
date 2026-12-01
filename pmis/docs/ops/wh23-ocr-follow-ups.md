# WH-23 OCR follow-ups (ops)

Nothing to operate yet: WH-23 is spec only (`docs/plans/specs/wh23-ocr-follow-ups.md`).

When #1552 (migration 1471) deploys:
- The migration drops and recreates the partial trigram index `document_texts_trgm` (predicate widened to `status IN ('done','ocr')`). Expect a short window where document-text search uses sequential scans; deploy in a normal window, not at search peak.
- OCR stays OFF (`documents.ocr.enabled` false) until the production image carries tesseract with ara+eng traineddata and poppler-utils. Do not switch it on before that is verified on the running image (`tesseract --list-langs` should show ara and eng).
- Image OCR and suggested document number/date are WAIT: pending a measurement of Arabic OCR quality on real scans. There is no switch for them.
