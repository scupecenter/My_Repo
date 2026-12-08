# Plan note for PR #1552: ENG-10 locks for sites/documents + ENG-14 OCR (draft, off by default)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1552-eng-10-locks-for-sites-documents-eng-14-.md`.

## Steps
1. Review the changed code listed in the spec note (26 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1470_entity_locks_site_document.sql, 1471_document_ocr_options.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
