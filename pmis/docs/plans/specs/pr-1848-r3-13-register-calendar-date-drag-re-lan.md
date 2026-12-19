# R3-13: register calendar date drag (re-land of #1022)

Spec note for PR #1848, extracted from the diff against its base branch (`build/r3-13-dnd-layer`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-13: register calendar date drag (re-land of #1022)
- Base branch: `build/r3-13-dnd-layer`
- Size: 9 files changed, 51 insertions(+), 9 deletions(-)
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
- register calendar drag wiring (${c.locale}) (`apps/web/e2e/register-calendar-drag.spec.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/Board.tsx`
- `apps/web/src/components/SitesBoard.tsx`
Tests:
- `apps/web/e2e/register-calendar-drag.spec.ts`
- `apps/web/src/pages/registerCalendar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-register-calendar-drag.md`
- `docs/customer/README.md`
- `docs/customer/register-calendar-drag.md`
