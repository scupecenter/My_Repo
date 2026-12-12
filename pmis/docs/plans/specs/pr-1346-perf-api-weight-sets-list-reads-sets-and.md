# perf(api): weight sets list reads sets and people in two queries

Spec note for PR #1346, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: perf(api): weight sets list reads sets and people in two queries
- Base branch: `main`
- Size: 3 files changed, 98 insertions(+), 4 deletions(-)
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
- the batched list (`apps/api/test/weights-list.test.ts`)
- resolves changed_by of every item to the person who wrote it, with two writers in one list (`apps/api/test/weights-list.test.ts`)
- returns the same body as the single get for each set (`apps/api/test/weights-list.test.ts`)
- keeps the code filter on the batched path (`apps/api/test/weights-list.test.ts`)

## Files
Code:
- `apps/api/src/dashboard/weights.service.ts`
Tests:
- `apps/api/test/weights-list.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-weights-list-batch.md`
