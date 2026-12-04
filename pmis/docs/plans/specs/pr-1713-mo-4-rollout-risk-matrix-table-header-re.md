# MO-4 rollout: risk matrix, table header, register columns and list values on the shared drag layer (R3-13)

Spec note for PR #1713, extracted from the diff against its base branch (`feat/dnd-unified`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: MO-4 rollout: risk matrix, table header, register columns and list values on the shared drag layer (R3-13)
- Base branch: `feat/dnd-unified`
- Size: 9 files changed, 88 insertions(+), 75 deletions(-)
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
- regcols.drag

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- puts each risk in its cell, lists unrated ones, and re-rates by drop or Alt + arrow (`apps/web/src/components/RegisterRiskMatrix.test.tsx`)
- TableKit header drag (MO-4) (`apps/web/src/components/TableKitHeaderDrag.test.tsx`)
- reorders a column by dropping its header on another (`apps/web/src/components/TableKitHeaderDrag.test.tsx`)
- does not drop onto a pinned column and does not pick one up (`apps/web/src/components/TableKitHeaderDrag.test.tsx`)

## Files
Code:
- `apps/web/src/components/RegisterRiskMatrix.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
Tests:
- `apps/web/src/components/RegisterRiskMatrix.test.tsx`
- `apps/web/src/components/TableKitHeaderDrag.test.tsx`
- `apps/web/src/pages/registerColumns.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-unified-dnd-rollout.md`
