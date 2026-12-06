# ENG-2: recycle bin for document files and merged sites

Spec note for PR #1531, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-2: recycle bin for document files and merged sites
- Base branch: `main`
- Size: 22 files changed, 943 insertions(+), 105 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1451_recycle_bin_documents.sql, 1454_recycle_bin_restore.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /documents (`apps/api/src/registers/recycle-bin.controller.ts`)
- GET /sites (`apps/api/src/registers/recycle-bin.controller.ts`)
- POST /documents/:id/restore (`apps/api/src/registers/recycle-bin.controller.ts`)

## Contract paths added
- /recycle-bin/documents/{id}/restore
- /recycle-bin/sites
- /recycle-bin/documents

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (19): docs_restore_title, docs_restore_note, docs_restored, sites_title, sites_hint, sites_note, sites_none, sites_merged, sites_kept, sites_when, docs_title, docs_hint, docs_note, docs_none, docs_file, docs_type, docs_site, docs_withdrawn, docs_until
- ar (19): docs_restore_title, docs_restore_note, docs_restored, sites_title, sites_hint, sites_note, sites_none, sites_merged, sites_kept, sites_when, docs_title, docs_hint, docs_note, docs_none, docs_file, docs_type, docs_site, docs_withdrawn, docs_until

## Tests added
- lists the withdrawn document files for a System Admin only (read only, 0.15.1451) (`apps/api/test/recycle-bin.test.ts`)
- restores nothing without a reason, refuses a file that is not withdrawn, and lists merged sites for a System Admin only (0.15.1454) (`apps/api/test/recycle-bin.test.ts`)
- lists the withdrawn document files, read only, under the records (`apps/web/src/pages/recycleBin.test.tsx`)
- lists the merged-away sites read only, with a link to the kept site and no restore (`apps/web/src/pages/recycleBin.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1451_recycle_bin_documents/migration.sql`
- `apps/api/prisma/migrations/1454_recycle_bin_restore/migration.sql`
- `apps/api/src/registers/recycle-bin.controller.ts`
- `apps/api/src/registers/recycle-bin.service.ts`
- `apps/web/src/api/recycleBin.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `contracts/openapi.yaml`
- `db/sql/1451_recycle_bin_documents.sql`
- `db/sql/1454_recycle_bin_restore.sql`
Tests:
- `apps/api/test/recycle-bin.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/recycleBin.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-recycle-bin-documents.md`
- `docs/changelog-fragments/2026-12-01-recycle-bin-restore.md`
- `docs/reference/relations-map.md`
- `docs/spec/recycle-bin-documents.md`
- `docs/spec/recycle-bin-restore.md`
