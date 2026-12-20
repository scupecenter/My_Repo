# Table batch 32: library forms on StandardTable

Spec note for PR #1313, extracted from the diff against its base branch (`feat/table-batch-31`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec. The PMO register-unification linkage in the same carrier is covered by `2026-12-19-pmo-unification-knowledge.md`.

## Summary
- Title: Table batch 32: library forms on StandardTable
- Base branch: `feat/table-batch-31`
- Size: 13 files changed
- Class: Behavior-changing: touches apps/web; additive database linkage for the PMO knowledge register
- Migration: `9706_pmo_unification_knowledge` (Prisma migration and byte-identical `pmis/db/sql` mirror), stacked behind #1311 and #1312; restack onto main is still owed before merge
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none; nullable `project_ref`, `plan_item_ref`, `pmo_request_ref`, `responsible_ref` and `due_date` columns plus a project-reference index are added to `wiki_pages` when that table exists

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 32 uses StandardTable (`apps/web/src/pages/tableBatch32.test.ts`)
- PMO unification forms, media and knowledge linkage columns (`apps/api/test/pmo-unification-knowledge.test.ts`)

## Files
Code:
- `apps/api/prisma/migrations/9706_pmo_unification_knowledge/migration.sql`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/pages/library/Forms.tsx`
- `db/sql/9706_pmo_unification_knowledge.sql`
Tests:
- `apps/api/test/pmo-unification-knowledge.test.ts`
- `apps/web/src/pages/tableBatch32.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-32.md`
- `docs/changelog-fragments/2026-12-19-pmo-unification-knowledge.md`
- `docs/plans/2026-11-30-table-batch-32.md`
- `docs/plans/2026-12-04-pr-1313-table-batch-32-library-forms-on-standard.md`
- `docs/plans/2026-12-19-pmo-unification-knowledge.md`
- `docs/plans/specs/pr-1313-table-batch-32-library-forms-on-standard.md`
- `docs/reference/migration-reservations.md`
