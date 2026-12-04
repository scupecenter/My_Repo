# feat(m005): upload policy valid_rows_only with per-row skipped list

Spec note for PR #1486, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(m005): upload policy valid_rows_only with per-row skipped list
- Base branch: `main`
- Size: 18 files changed, 911 insertions(+), 26 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1410_valid_rows_only.sql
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
- en (4): outcome_skipped_rows_title, outcome_skipped_rows_item, policy_valid_rows_only, policy_valid_rows_only_hint
- ar (4): outcome_skipped_rows_title, outcome_skipped_rows_item, policy_valid_rows_only, policy_valid_rows_only_hint

## Tests added
- valid_rows_only applies the valid row, leaves out the formula row with its reason code, does not open sites; the download lists it (`apps/api/test/upload-policy.test.ts`)
- valid_rows_only: the outcome lists each skipped row with its reason code (m005) (`apps/web/src/pages/masterCreateSites.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1410_valid_rows_only/migration.sql`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/settings/imports-settings.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/Reconciliation.tsx`
- `contracts/openapi.yaml`
- `db/sql/1410_valid_rows_only.sql`
Tests:
- `apps/api/test/upload-policy.test.ts`
- `apps/web/src/pages/masterCreateSites.test.tsx`
- `apps/web/src/pages/uploadPolicy.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-upload-policy-valid-rows-only.md`
- `docs/customer/imports.md`
