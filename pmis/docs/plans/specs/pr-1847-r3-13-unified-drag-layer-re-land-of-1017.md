# R3-13: unified drag layer (re-land of #1017, risk matrix included)

Spec note for PR #1847, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-13: unified drag layer (re-land of #1017, risk matrix included)
- Base branch: `main`
- Size: 20 files changed (prepared on main 78dc04836d38 in wave12 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (6): instructions, picked, over, over_none, dropped, cancelled
- ar (6): instructions, picked, over, over_none, dropped, cancelled

## Tests added
- puts each risk in its cell, lists unrated ones, and re-rates by drop or Alt + arrow (`apps/web/src/components/RegisterRiskMatrix.test.tsx`)
- MO-4 unified drag and drop (`apps/web/src/components/dnd/Dnd.test.tsx`)
- shows a ghost and a placeholder while dragging and reports the drop (`apps/web/src/components/dnd/Dnd.test.tsx`)
- a disabled item cannot be picked up (`apps/web/src/components/dnd/Dnd.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/Board.tsx`
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/RegisterRiskMatrix.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SitesBoard.tsx`
- `apps/web/src/components/TasksBoard.tsx`
- `apps/web/src/components/dnd/Dnd.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/components/RegisterRiskMatrix.test.tsx`
- `apps/web/src/components/calendarGrid.test.tsx`
- `apps/web/src/components/dnd/Dnd.test.tsx`
- `apps/web/src/pages/kanbanBoards.test.tsx`
- `apps/web/src/pages/registerBoardTraits.test.tsx`
- `apps/web/src/test/dnd.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-unified-dnd.md`
