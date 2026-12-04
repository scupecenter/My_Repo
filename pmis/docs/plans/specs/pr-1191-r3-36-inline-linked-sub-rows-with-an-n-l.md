# R3-36: inline linked sub-rows with an N linked column

Spec note for PR #1191, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: R3-36: inline linked sub-rows with an N linked column
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/LinkedSubRows.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/linkedSubRows.test.tsx`
- `apps/web/src/lib/uiExtras.linked-subrows.test.ts`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/registerLinkedSubRows.test.tsx`
## Tests
- `apps/web/src/components/linkedSubRows.test.tsx`
- `apps/web/src/lib/uiExtras.linked-subrows.test.ts`
- `apps/web/src/pages/registerLinkedSubRows.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-cell-history-popover.md`
- `docs/changelog-fragments/2026-11-30-linked-subrows.md`
- `docs/changelog-fragments/2026-11-30-pinned-view-chips.md`
- `docs/ops/cell-history-popover.md`
- `docs/ops/linked-subrows.md`
- `docs/ops/pinned-view-chips.md`
