# Extra 6: merge duplicate companies (1084, 0.15.1084)

Spec note for PR #1427, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Extra 6: merge duplicate companies (1084, 0.15.1084)
- Base branch: `main`
- Size: 19 files changed, 1032 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1901_merge_companies.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/company-merge/preview (`apps/api/src/contractors/company-merge.controller.ts`)
- POST /settings/company-merge (`apps/api/src/contractors/company-merge.controller.ts`)

## Contract paths added
- /settings/company-merge/preview
- /settings/company-merge

## Schema models added
- none

## Settings keys referenced
- settings.audited

## Strings added (key names)
- en (21): title, note, keep, duplicate, preview, moves, stays, clashes, clashes_note, primary_contact, method, m_keep, m_duplicate, merge, done, same_party, unknown_party, different_type, system_party, keep_hidden, duplicate_already_hidden
- ar (21): title, note, keep, duplicate, preview, moves, stays, clashes, clashes_note, primary_contact, method, m_keep, m_duplicate, merge, done, same_party, unknown_party, different_type, system_party, keep_hidden, duplicate_already_hidden

## Tests added
- company merge (`apps/api/test/company-merge.test.ts`)
- previews, refuses wrong pairs, merges, hides the duplicate and audits the counts (`apps/api/test/company-merge.test.ts`)
- settles the primary contact, the same-name team and the shared onboarding item without deleting anything (`apps/api/test/company-merge.test.ts`)
- a user without the Settings right can neither preview nor merge (`apps/api/test/company-merge.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1901_merge_companies/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/contractors/company-merge.controller.ts`
- `apps/api/src/contractors/company-merge.service.ts`
- `apps/web/src/api/companyMerge.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.search.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/CompanyMerge.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1901_merge_companies.sql`
Tests:
- `apps/api/test/company-merge.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-company-merge.md`
