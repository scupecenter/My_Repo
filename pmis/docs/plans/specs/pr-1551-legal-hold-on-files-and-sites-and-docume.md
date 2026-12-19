# Legal hold on files and sites, and document classification (items 19 and 20)

Spec note for PR #1551, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Legal hold on files and sites, and document classification (items 19 and 20)
- Base branch: `main`
- Size: 30 files changed, 1540 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1370_legal_hold.sql, 1902_document_classification.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/documents/legal-hold.controller.ts`)
- POST / (`apps/api/src/documents/legal-hold.controller.ts`)
- POST /:id/release (`apps/api/src/documents/legal-hold.controller.ts`)

## Contract paths added
- /legal-holds
- /legal-holds/{hold_id}/release

## Schema models added
- none

## Settings keys referenced
- docs.lib.cls
- docs.lib.cls_hint
- docs.lib.cls_public
- docs.lib.cls_internal
- docs.lib.cls_restricted
- lh.site_unknown
- lh.placed
- lh.title
- lh.note
- lh.place_hint
- lh.place
- lh.scope
- lh.scope_hint
- lh.scope_site
- lh.scope_file
- lh.site_id
- lh.file_id
- lh.site_hint
- lh.file_hint
- lh.place_btn
- lh.show
- lh.st_active
- lh.st_released
- lh.st_all
- lh.none
- lh.col_target
- lh.col_reason
- lh.col_placed
- lh.col_status
- lh.release_hint
- and 5 more

## Strings added (key names)
- en (40): legal_hold, restricted_document, section_documents_legal-holds, cls, cls_hint, cls_public, cls_internal, cls_restricted, title, note, place, place_hint, place_btn, scope, scope_hint, scope_site, scope_file, site_id, file_id, site_hint, file_hint, site_unknown, confirm_site, confirm_file, placed
- ar (40): legal_hold, restricted_document, section_documents_legal-holds, cls, cls_hint, cls_public, cls_internal, cls_restricted, title, note, place, place_hint, place_btn, scope, scope_hint, scope_site, scope_file, site_id, file_id, site_hint, file_hint, site_unknown, confirm_site, confirm_file, placed

## Tests added
- document classification (`apps/api/test/document-classification.test.ts`)
- internal (default) changes nothing; restricted closes the download to outsiders and audits the level (`apps/api/test/document-classification.test.ts`)
- the level is part of the type spec and only the three values are accepted (`apps/api/test/document-classification.test.ts`)
- legal hold (`apps/api/test/legal-hold.test.ts`)
- a hold on a file blocks the withdrawal (409 legal_hold) until it is released; place and release are audited (`apps/api/test/legal-hold.test.ts`)
- a hold on a site blocks the withdrawal of every file in its slots (`apps/api/test/legal-hold.test.ts`)
- only a System Admin places, releases and lists; an unknown target and a bad scope are refused (`apps/api/test/legal-hold.test.ts`)
- place and release need a fresh step-up, as the other admin routes do (`apps/api/test/legal-hold.test.ts`)
- a real data reset is refused while a hold is active (the check runs before anything is deleted); released, the check passes (`apps/api/test/legal-hold.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1370_legal_hold/migration.sql`
- `apps/api/prisma/migrations/1902_document_classification/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/db-errors.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/documents/legal-hold.controller.ts`
- `apps/api/src/documents/legal-hold.service.ts`
- `apps/api/src/documents/library.service.ts`
- `apps/api/src/documents/zip.service.ts`
- `apps/web/src/api/legalHolds.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/library/LegalHoldAction.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/LegalHoldsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1370_legal_hold.sql`
- `db/sql/1902_document_classification.sql`
- `tools/rls-allowlist.txt`
Tests:
- `apps/api/test/document-classification.test.ts`
- `apps/api/test/legal-hold.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-legal-hold.md`
- `docs/spec/legal-hold.md`
