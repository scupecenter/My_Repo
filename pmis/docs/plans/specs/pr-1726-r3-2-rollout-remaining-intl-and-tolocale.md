# R3-2 rollout: remaining Intl and toLocaleString sites go through lib/format

Spec note for PR #1726, extracted from the diff against its base branch (`feat/e2-value-formatter`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-2 rollout: remaining Intl and toLocaleString sites go through lib/format
- Base branch: `feat/e2-value-formatter`
- Size: 5 files changed, 48 insertions(+)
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
- Intl call sites moved onto the formatter (R3-2 rollout) (`apps/web/src/lib/format.test.ts`)

## Files
Code:
- `apps/web/src/components/SiteMasterGrid.tsx`
Tests:
- `apps/web/src/lib/format.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-value-formatter-rollout.md`
