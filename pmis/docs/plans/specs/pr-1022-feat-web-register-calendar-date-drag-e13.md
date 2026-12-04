# feat(web): register calendar date drag (E13, R2-6)

Spec note for PR #1022, extracted from the diff against its base branch (`feat/dnd-unified`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): register calendar date drag (E13, R2-6)
- Base branch: `feat/dnd-unified`
- Size: 11 files changed, 106 insertions(+), 27 deletions(-)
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
- E13: a drag to another day goes to the page save with the date field; a record the user may not edit is refused and nothing is saved (`apps/web/src/pages/registerCalendar.test.tsx`)
- E13: an editable record moved to another day calls onMove with the date field and the day (`apps/web/src/pages/registerCalendar.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/Board.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SitesBoard.tsx`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/e2e/register-calendar-drag.spec.ts`
- `apps/web/src/pages/registerCalendar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-register-calendar-drag.md`
- `docs/customer/README.md`
- `docs/customer/register-calendar-drag.md`
