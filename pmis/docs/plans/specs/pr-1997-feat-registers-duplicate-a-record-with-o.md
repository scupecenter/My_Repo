# feat(registers): duplicate a record with options for every register (R3-9, 0972)

Spec note for PR #1997, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(registers): duplicate a record with options for every register (R3-9, 0972)
- Base branch: `main`
- Size: 29 files changed, 1828 insertions(+), 276 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 972_record_duplicate.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /:key/records/:id/duplicate (`apps/api/src/registers/registers.controller.ts`)
- GET /record-duplicate (`apps/api/src/settings/record-duplicate-settings.controller.ts`)
- PUT /record-duplicate (`apps/api/src/settings/record-duplicate-settings.controller.ts`)

## Contract paths added
- /settings/record-duplicate
- /registers/{register_key}/records/{record_id}/duplicate

## Schema models added
- none

## Settings keys referenced
- common.save
- settings.audited

## Strings added (key names)
- en (18): title, make, copies, copies_range, files, links, site, site_hint, edit_first, done_one, done_other, skipped_one, skipped_other, skipped_list, settings_title, settings_note, settings_max, settings_confirm
- ar (18): title, make, copies, copies_range, files, links, site, site_hint, edit_first, done_one, done_other, skipped_one, skipped_other, skipped_list, settings_title, settings_note, settings_max, settings_confirm

## Tests added
- record duplicate policy (0972) (`apps/api/test/record-duplicate.test.ts`)
- reads the policy, validates the change, and audits it (`apps/api/test/record-duplicate.test.ts`)
- refuses a user who is not an admin (`apps/api/test/record-duplicate.test.ts`)
- the options dialog makes several copies at once and refuses more than the limit (`apps/web/src/pages/registerDuplicate.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021254_record_duplicate/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/settings/record-duplicate-settings.controller.ts`
- `apps/api/src/settings/record-duplicate-settings.service.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/DuplicateDialog.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/RecordDuplicateCard.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/972_record_duplicate.sql`
Tests:
- `apps/api/test/record-duplicate.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerDuplicate.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-record-duplicate.md`
