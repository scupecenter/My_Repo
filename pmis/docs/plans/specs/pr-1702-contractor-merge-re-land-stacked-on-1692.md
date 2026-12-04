# Contractor merge (re-land, stacked on #1692)

Spec note for PR #1702, written in the verification pass from the diff against its base branch (feat/di7-file-inbox-reland). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Contractor merge (re-land, stacked on #1692)
- Base branch: `feat/di7-file-inbox-reland`
- Migration: 1642_contractor_merge

## Files
- `HANDOVER.md`
- `apps/api/prisma/migrations/1642_contractor_merge/migration.sql`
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
- `db/sql/1642_contractor_merge.sql`
## Tests
- `apps/api/test/intake-staging.test.ts`
- `apps/web/src/pages/settings/ContractorMerge.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-01-contractor-merge.md`
