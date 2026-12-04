# DI-7 file inbox (re-land, stacked on #1686)

Spec note for PR #1692, extracted from the diff against its base branch (`feat/di5-merge-gate-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DI-7 file inbox (re-land, stacked on #1686)
- Base branch: `feat/di5-merge-gate-reland`
- Size: 24 files changed, 912 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1636_file_inbox.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /import-intake/inbox (`apps/api/src/master-import/master-import.controller.ts`)
- GET /imports/inbox (`apps/api/src/settings/imports-settings.controller.ts`)
- PUT /imports/inbox (`apps/api/src/settings/imports-settings.controller.ts`)

## Contract paths added
- /settings/imports/inbox
- /import-intake/inbox

## Schema models added
- none

## Settings keys referenced
- common.save
- settings.audited

## Strings added (key names)
- en (18): inbox_hint, inbox_file, inbox_table, inbox_column, inbox_names, inbox_confirm, inbox_cancel, inbox_staged, inbox_skip_no_rule_matched, inbox_skip_below_min_score, inbox_skip_no_values, inbox_title, inbox_note, inbox_enabled, inbox_words_site, inbox_words_contractor, inbox_words_user, inbox_min
- ar (18): inbox_hint, inbox_file, inbox_table, inbox_column, inbox_names, inbox_confirm, inbox_cancel, inbox_staged, inbox_skip_no_rule_matched, inbox_skip_below_min_score, inbox_skip_no_values, inbox_title, inbox_note, inbox_enabled, inbox_words_site, inbox_words_contractor, inbox_words_user, inbox_min

## Tests added
- inbox classification (`apps/api/test/inbox-classify-unit.test.ts`)
- scores an equal header 3, a header holding the words 2, others 0 (`apps/api/test/inbox-classify-unit.test.ts`)
- takes the best column and the distinct names, with their row (`apps/api/test/inbox-classify-unit.test.ts`)
- leaves a table alone when no rule matches or the score is under the minimum (`apps/api/test/inbox-classify-unit.test.ts`)
- keeps the rules of the file inbox in a setting that only the System Admin changes, with a reason (`apps/api/test/intake-staging.test.ts`)
- file inbox rules (mock API) (`apps/web/src/pages/settings/InboxSettings.test.tsx`)
- is on by default and is changed with a reason (`apps/web/src/pages/settings/InboxSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1636_file_inbox/migration.sql`
- `apps/api/src/master-import/inbox-classify.ts`
- `apps/api/src/master-import/mapping.service.ts`
- `apps/api/src/master-import/master-import.controller.ts`
- `apps/api/src/settings/imports-settings.controller.ts`
- `apps/api/src/settings/imports-settings.service.ts`
- `apps/web/src/api/masterImport.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.masterImport.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/IntakeReview.tsx`
- `apps/web/src/pages/settings/Imports.tsx`
- `contracts/openapi.yaml`
- `db/sql/1636_file_inbox.sql`
Tests:
- `apps/api/test/inbox-classify-unit.test.ts`
- `apps/api/test/intake-staging.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/InboxSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-di7-file-inbox.md`
