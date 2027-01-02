# feat(registers): saved views keep the row grouping (XL-7 g3)

Spec note for PR #1523, extracted from the diff against its base branch (`feat/register-groups-g2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(registers): saved views keep the row grouping (XL-7 g3)
- Base branch: `feat/register-groups-g2`
- Size: 6 files changed, 29 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/web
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
- lets a range extend only inside one group (`apps/web/src/lib/registerGroups.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/lib/registerGroups.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/lib/registerGroups.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-register-row-grouping.md`
- `docs/customer/register-row-grouping.md`
