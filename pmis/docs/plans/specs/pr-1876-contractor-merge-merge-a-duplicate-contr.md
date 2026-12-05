# Contractor merge: merge a duplicate contractor into the one that stays (re-land of #927, migration 1851)

Spec note for PR #1876, extracted from the diff against its base branch (`di/reland/di5-merge-gate`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Contractor merge: merge a duplicate contractor into the one that stays (re-land of #927, migration 1851)
- Base branch: `di/reland/di5-merge-gate`
- Size: 20 files changed, 896 insertions(+), 4 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1851_contractor_merge.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/contractor-merge/preview (`apps/api/src/sites/site-merge.controller.ts`)
- GET /settings/contractor-merge/log (`apps/api/src/sites/site-merge.controller.ts`)
- POST /settings/contractor-merge (`apps/api/src/sites/site-merge.controller.ts`)

## Contract paths added
- /settings/contractor-merge/preview
- /settings/contractor-merge
- /settings/contractor-merge/log

## Schema models added
- none

## Settings keys referenced
- settings.audited

## Strings added (key names)
- en (19): title, note, keep, duplicate, preview, moves, aliases, merge, done, log, log_row, log_none, same_contractor, keep_hidden, duplicate_already_hidden, different_type, both_have_row, no_access, unknown_contractor
- ar (19): title, note, keep, duplicate, preview, moves, aliases, merge, done, log, log_row, log_none, same_contractor, keep_hidden, duplicate_already_hidden, different_type, both_have_row, no_access, unknown_contractor

## Tests added
- merges a duplicate contractor into the one that stays: the references and the aliases move, the duplicate is hidden, and a clash refuses (`apps/api/test/intake-staging.test.ts`)
- merge duplicate contractors (mock API) (`apps/web/src/pages/settings/ContractorMerge.test.tsx`)
- shows the preview, refuses the same contractor twice, merges with a reason and shows the log (`apps/web/src/pages/settings/ContractorMerge.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1851_contractor_merge/migration.sql`
- `apps/api/src/settings/imports-settings.controller.ts`
- `apps/api/src/sites/site-merge.controller.ts`
- `apps/api/src/sites/site-merge.service.ts`
- `apps/web/src/api/contractorMerge.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/ContractorMerge.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1851_contractor_merge.sql`
Tests:
- `apps/api/test/intake-staging.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ContractorMerge.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-contractor-merge.md`
