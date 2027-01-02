# feat(finance-hub): earned value progress from the Project Status weight tree

Spec note for PR #1059, extracted from the diff against its base branch (`feat/budget-actual-advances`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(finance-hub): earned value progress from the Project Status weight tree
- Base branch: `feat/budget-actual-advances`
- Size: 7 files changed, 87 insertions(+), 13 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- finance budget report: earned value follows the weight tree, not the task share (`apps/api/test/finance-budget-ev-weight-tree.test.ts`)
- a site with approved milestone tasks but no measured weight-tree items has no progress (`apps/api/test/finance-budget-ev-weight-tree.test.ts`)

## Files
Code:
- `apps/api/src/finance-hub/finance-budget.service.ts`
- `apps/web/src/api/schema.d.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/finance-budget-ev-weight-tree.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-budget-ev-weight-tree.md`
- `docs/reference/relations-map.md`
- `docs/spec/budget-ev-weight-tree.md`
