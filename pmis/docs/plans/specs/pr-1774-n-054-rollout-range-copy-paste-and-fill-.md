# N-054 rollout: range copy, paste and fill-down on the site task grid

Spec note for PR #1774, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-054 rollout: range copy, paste and fill-down on the site task grid
- Base branch: `main`
- Size: 8 files changed, 290 insertions(+), 6 deletions(-)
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
- task grid range edit: option, paste and note (${c.locale}) (`apps/web/e2e/task-grid-range.spec.ts`)
- TaskGrid range edit (N-054) (`apps/web/src/components/TaskGrid.range.test.tsx`)
- copies the selected range as spreadsheet text (`apps/web/src/components/TaskGrid.range.test.tsx`)
- extends the range with Shift+Arrow and copies the keyboard columns (`apps/web/src/components/TaskGrid.range.test.tsx`)
- pastes a block from the top-left cell through the one-cell save (`apps/web/src/components/TaskGrid.range.test.tsx`)
- fills the range from one pasted value and with Ctrl+D (`apps/web/src/components/TaskGrid.range.test.tsx`)
- skips and counts cells that cannot take the value (`apps/web/src/components/TaskGrid.range.test.tsx`)
- does nothing when the Display option rangeedit is off (`apps/web/src/components/TaskGrid.range.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/TaskGrid.tsx`
Tests:
- `apps/web/e2e/task-grid-range.spec.ts`
- `apps/web/src/components/TaskGrid.range.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-task-grid-range-edit.md`
- `docs/customer/site-tasks-range-edit.md`
