# L-A7: has/has-no link filters and roll-ups

Spec note for PR #1231, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-A7: has/has-no link filters and roll-ups
- Base branch: `main`
- Size: 18 files changed, 362 insertions(+), 66 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /:register_key/link-counts (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/{key}/link-counts

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (2): link_counts_col, link_counts_hint
- ar (2): link_counts_col, link_counts_hint

## Tests added
- L-A7: a register offers has / has no link fields and roll-up counts from the declared links, and the list accepts them (`apps/api/test/f3-view-filters.test.ts`)
- POST /registers/:key/link-counts (`apps/api/test/link-counts.test.ts`)
- refuses a malformed register key and a list of ids that is empty, not ids, or longer than 200 (`apps/api/test/link-counts.test.ts`)
- answers an empty map for ids that are not records of the register (`apps/api/test/link-counts.test.ts`)
- counts a filled link field as out for the source and as in for the target (`apps/api/test/link-counts.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `contracts/openapi.yaml`
- `tools/register-visibility-baseline.json`
Tests:
- `apps/api/test/f3-view-filters.test.ts`
- `apps/api/test/link-counts.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-link-filters.md`
- `docs/ops/link-filters.md`
