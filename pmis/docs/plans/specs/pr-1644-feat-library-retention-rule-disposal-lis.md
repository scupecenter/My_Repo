# feat(library): retention rule, disposal list, generated-form search, stored checksum (items 18, 21)

Spec note for PR #1644, extracted from the diff against its base branch (`feat/legal-hold`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(library): retention rule, disposal list, generated-form search, stored checksum (items 18, 21)
- Base branch: `feat/legal-hold`
- Size: 24 files changed, 1204 insertions(+), 73 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1385_library_retention_text.sql, 1386_library_read_functions.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/library-retention (`apps/api/src/library/library.controller.ts`)
- PUT /settings/library-retention/:doc_type_id (`apps/api/src/library/library.controller.ts`)
- GET /library/disposal-due (`apps/api/src/library/library.controller.ts`)
- GET /library/files/:file_id/sha256 (`apps/api/src/library/library.controller.ts`)

## Contract paths added
- /settings/library-retention
- /settings/library-retention/{doc_type_id}
- /library/disposal-due
- /library/files/{file_id}/sha256

## Schema models added
- none

## Settings keys referenced
- lret.saved
- lret.title
- lret.note
- lret.months
- lret.basis
- lret.basis_uploaded
- lret.basis_approved
- lret.reason
- lret.save
- lret.due_title
- lret.due_note
- lret.due_none
- lret.due_since

## Strings added (key names)
- en (13): title, note, months, basis, basis_uploaded, basis_approved, reason, save, saved, due_title, due_note, due_none, due_since
- ar (13): title, note, months, basis, basis_uploaded, basis_approved, reason, save, saved, due_title, due_note, due_none, due_since

## Tests added
- the retention rule of a document type (`apps/api/test/library-retention.test.ts`)
- sets, changes and switches off a rule with a reason, keeps the row and audits each change (`apps/api/test/library-retention.test.ts`)
- is refused for a user without the document types right, and reads stay open to a signed-in user (`apps/api/test/library-retention.test.ts`)
- lists the files past their retention read only and answers the stored checksum (`apps/api/test/library-retention.test.ts`)
- the text of generated forms and templates (`apps/api/test/library-retention.test.ts`)
- keeps a normalised text beside the HTML, without tags or scripts, and the column stays closed to the app role (`apps/api/test/library-retention.test.ts`)
- Settings, Library: retention rule per document type (`apps/web/src/pages/settings/LibraryRetentionSettings.test.tsx`)
- lists each document type with no rule by default, and the files past the rule read only (`apps/web/src/pages/settings/LibraryRetentionSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1385_library_retention_text/migration.sql`
- `apps/api/prisma/migrations/1386_library_read_functions/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/library/library.controller.ts`
- `apps/api/src/library/library.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/web/src/api/library.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/ArchiveSettings.tsx`
- `apps/web/src/pages/settings/LibraryRetentionSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1385_library_retention_text.sql`
- `db/sql/1386_library_read_functions.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/library-retention.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/LibraryRetentionSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-library-retention.md`
