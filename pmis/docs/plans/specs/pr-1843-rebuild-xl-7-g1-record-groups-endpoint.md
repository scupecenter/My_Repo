# Rebuild: XL-7 g1 record groups endpoint

Spec note for PR #1843, extracted from the diff against its base branch (`feat/grid-excel-c3-r`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rebuild: XL-7 g1 record groups endpoint
- Base branch: `feat/grid-excel-c3-r`
- Size: 11 files changed, 405 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET /:key/records/groups (`apps/api/src/registers/registers.controller.ts`)

## Contract paths added
- /registers/{register_key}/records/groups

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- register record groups (0.15.1411) (`apps/api/test/register-record-groups.test.ts`)
- groups by one column with counts and sums, blanks last and merged (`apps/api/test/register-record-groups.test.ts`)
- the group subtotals add up to the totals endpoint (`apps/api/test/register-record-groups.test.ts`)
- two levels nest and the parent sums its children (`apps/api/test/register-record-groups.test.ts`)
- respects the list filters (`apps/api/test/register-record-groups.test.ts`)
- refuses an unknown column, the same column twice, a text subtotal column and a missing by (`apps/api/test/register-record-groups.test.ts`)
- a region-limited caller groups only the rows they may read (`apps/api/test/register-record-groups.test.ts`)
- totalColCodes (0.15.1376 + XL-6 e2) (`apps/web/src/lib/registerTotals.test.ts`)
- picks the visible number-typed columns, a computed column included (`apps/web/src/lib/registerTotals.test.ts`)
- an empty table totals nothing (`apps/web/src/lib/registerTotals.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/lib/registerTotals.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/register-record-groups.test.ts`
- `apps/web/src/lib/registerTotals.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-register-record-groups.md`
