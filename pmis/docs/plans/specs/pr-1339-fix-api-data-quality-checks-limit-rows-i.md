# fix(api): data-quality checks limit rows in SQL, not after fetching all of them

Spec note for PR #1339, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(api): data-quality checks limit rows in SQL, not after fetching all of them
- Base branch: `main`
- Size: 4 files changed, 119 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- data quality report limit on PostgreSQL (#1339) (`apps/api/test/data-quality-limit-db.test.ts`)
- returns max_rows rows in binary site-code order with the true total and truncated (`apps/api/test/data-quality-limit-db.test.ts`)
- data quality report limit (#1339) (`apps/api/test/data-quality-limit.test.ts`)
- asks the database for the limit and the total, and reads count and truncated from the total (`apps/api/test/data-quality-limit.test.ts`)
- is not truncated when the total equals the rows returned, and is empty with no rows (`apps/api/test/data-quality-limit.test.ts`)

## Files
Code:
- `apps/api/src/data-quality/data-quality.service.ts`
Tests:
- `apps/api/test/data-quality-limit-db.test.ts`
- `apps/api/test/data-quality-limit.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-data-quality-limit.md`
