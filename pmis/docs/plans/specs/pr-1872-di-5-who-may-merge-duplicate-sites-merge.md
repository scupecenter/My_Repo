# DI-5: who may merge duplicate sites, merge log (re-land of #917, migration 1635)

Spec note for PR #1872, extracted from the diff against its base branch (`di/feat/di5-dedupe-suggestions`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DI-5: who may merge duplicate sites, merge log (re-land of #917, migration 1635)
- Base branch: `di/feat/di5-dedupe-suggestions`
- Size: 20 files changed, 710 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1635_merge_gate.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /imports/merge (`apps/api/src/settings/imports-settings.controller.ts`)
- PUT /imports/merge (`apps/api/src/settings/imports-settings.controller.ts`)
- GET /settings/site-merge/log (`apps/api/src/sites/site-merge.controller.ts`)

## Contract paths added
- /settings/imports/merge
- /settings/site-merge/log

## Schema models added
- none

## Settings keys referenced
- common.save
- settings.audited

## Strings added (key names)
- en (8): merge_title, merge_note, merge_templates_owner, merge_confirm_on, merge_confirm_off, merge_log, merge_log_row, merge_log_none
- ar (8): merge_title, merge_note, merge_templates_owner, merge_confirm_on, merge_confirm_off, merge_log, merge_log_row, merge_log_none

## Tests added
- lets a holder of templates edit merge duplicate sites only while the setting is on; the System Admin always may (`apps/api/test/intake-staging.test.ts`)
- who may merge duplicate sites (mock API) (`apps/web/src/pages/settings/MergeSettings.test.tsx`)
- is on by default, is changed with a reason, and shows the merge log (`apps/web/src/pages/settings/MergeSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1635_merge_gate/migration.sql`
- `apps/api/src/settings/imports-settings.controller.ts`
- `apps/api/src/settings/imports-settings.service.ts`
- `apps/api/src/sites/site-merge.controller.ts`
- `apps/api/src/sites/site-merge.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/Imports.tsx`
- `contracts/openapi.yaml`
- `db/sql/1635_merge_gate.sql`
Tests:
- `apps/api/test/intake-staging.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/MergeSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-di5-merge-gate.md`
