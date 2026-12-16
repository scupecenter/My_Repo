# FINAL-S3: free text to Settings lists (4 fields, migration 1153)

Spec note for PR #1205, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-S3: free text to Settings lists (4 fields, migration 1153)
- Base branch: `main`
- Size: 7 files changed, 158 insertions(+)
- Class: Behavior-changing: touches apps/api, db
- Migration: 1153_free_text_to_lists.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- free text fields converted to Settings lists (1153) (`apps/api/test/free-text-to-lists.test.ts`)
- points the four fields at their list catalogues (`apps/api/test/free-text-to-lists.test.ts`)
- keeps the quarantine exit a closed set of the three values the stock postings accept, and the other lists open (`apps/api/test/free-text-to-lists.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1153_free_text_to_lists/migration.sql`
- `db/sql/1153_free_text_to_lists.sql`
Tests:
- `apps/api/test/free-text-to-lists.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-free-text-to-lists.md`
- `docs/ops/free-text-to-lists.md`
