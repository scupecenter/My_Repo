# WH-18: retention per document type and the due-for-disposal list

Spec note for PR #1630, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-18: retention per document type and the due-for-disposal list
- Base branch: `main`
- Size: 26 files changed, 1125 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1515_library_retention.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/library-retention (`apps/api/src/library/library.controller.ts`)
- PUT /settings/library-retention (`apps/api/src/library/library.controller.ts`)
- GET /library/disposal (`apps/api/src/library/library.controller.ts`)

## Contract paths added
- /library/disposal
- /settings/library-retention

## Schema models added
- none

## Settings keys referenced
- lret.saved
- lret.title
- lret.note
- lret.col_type
- lret.col_years
- lret.keep_forever
- lret.range
- ui.guard_settings
- common.save

## Strings added (key names)
- en (22): section_documents_retention, tab_disposal, due_shown, title, note, col_type, col_years, keep_forever, range, saved, search, none, col_site, col_region, col_document, col_file, col_approved, col_due, col_overdue, years, overdue_days, open_archive
- ar (22): section_documents_retention, tab_disposal, due_shown, title, note, col_type, col_years, keep_forever, range, saved, search, none, col_site, col_region, col_document, col_file, col_approved, col_due, col_overdue, years, overdue_days, open_archive

## Tests added
- Library > Disposal (`apps/web/src/pages/library/Disposal.test.tsx`)
- lists the due documents with their retention, due date, overdue days and the deep link to the Archive (`apps/web/src/pages/library/Disposal.test.tsx`)
- searches across site, document number and file, and shows the empty state (`apps/web/src/pages/library/Disposal.test.tsx`)
- Settings > Documents > Retention (`apps/web/src/pages/settings/LibraryRetention.test.tsx`)
- lists every document type, saves the years with a reason and keeps the saved value (`apps/web/src/pages/settings/LibraryRetention.test.tsx`)
- refuses a number outside 1 to 100 before saving (`apps/web/src/pages/settings/LibraryRetention.test.tsx`)
- clearing a set value means kept forever (`apps/web/src/pages/settings/LibraryRetention.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1515_library_retention/migration.sql`
- `apps/api/src/library/library.controller.ts`
- `apps/api/src/library/library.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/library.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.library.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/library/Disposal.tsx`
- `apps/web/src/pages/library/LibraryTabs.tsx`
- `apps/web/src/pages/settings/LibraryRetention.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1515_library_retention.sql`
Tests:
- `apps/api/test/nav-layout.test.ts`
- `apps/web/src/pages/library/Disposal.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/LibraryRetention.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-library-retention.md`
- `docs/ops/library-retention.md`
- `docs/reference/relations-map.md`
