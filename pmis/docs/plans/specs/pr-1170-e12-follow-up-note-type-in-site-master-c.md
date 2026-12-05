# E12 follow-up: note type in Site Master columns, task inputs and task panel fields

Spec note for PR #1170, extracted from the diff against its base branch (`feat/e12-note-field`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E12 follow-up: note type in Site Master columns, task inputs and task panel fields
- Base branch: `feat/e12-note-field`
- Size: 31 files changed, 285 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1110_site_note_type.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (7): col_type, type_text, type_note, type_number, type_date, type_list, type_yes_no
- ar (7): col_type, type_text, type_note, type_number, type_date, type_list, type_yes_no

## Tests added
- note type of task inputs and Site Master columns (`apps/api/test/site-note-type.test.ts`)
- is accepted by both columns and a note takes any text (`apps/api/test/site-note-type.test.ts`)
- the cell editor of a note input is the note editor; other types are unchanged (`apps/api/test/site-note-type.test.ts`)
- note cell of the wide table (`apps/web/src/components/noteWide.test.tsx`)
- edits a note cell in a textarea and saves the value (`apps/web/src/components/noteWide.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1110_site_note_type/migration.sql`
- `apps/api/src/master-import/mapping.service.ts`
- `apps/api/src/site-master/site-master-columns.ts`
- `apps/api/src/site-master/site-master-sections.ts`
- `apps/api/src/site-master/site-master.service.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/api/src/workflow/workflow.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/siteMasterColumns.ts`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/components/TaskRegisterFields.tsx`
- `apps/web/src/components/WideTable.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.siteColumns.ts`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/settings/studio/StudioColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/1110_site_note_type.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/site-note-type.test.ts`
- `apps/web/src/components/noteWide.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-note-site-master.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/ops/note-field-site-master.md`
- `docs/ops/note-field.md`
