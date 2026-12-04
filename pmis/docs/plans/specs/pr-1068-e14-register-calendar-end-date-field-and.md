# E14: Register calendar end date field and resizable bars

Spec note for PR #1068, extracted from the diff against its base branch (`feat/calendar-date-drag`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E14: Register calendar end date field and resizable bars
- Base branch: `feat/calendar-date-drag`
- Size: 15 files changed, 219 insertions(+), 15 deletions(-)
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
- en (5): end_field, end_none, resize, resize_tip, dates_saved
- ar (5): end_field, end_none, resize, resize_tip, dates_saved

## Tests added
- register calendar end date field (${c.locale}) (`apps/web/e2e/calendar-resize.spec.ts`)
- CalendarGrid bars (`apps/web/src/components/calendarGrid.test.tsx`)
- draws the item on each of its days, with the end handle on the last day only (`apps/web/src/components/calendarGrid.test.tsx`)
- the arrow keys move the end by a day and stop at the start (`apps/web/src/components/calendarGrid.test.tsx`)
- dragging the handle to another day resizes; without onResize there is no handle (`apps/web/src/components/calendarGrid.test.tsx`)
- E14: the Layout panel offers an End date field, kept in the URL as cale, that is never the start field (`apps/web/src/pages/registerCalendar.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/monthGrid.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/e2e/calendar-resize.spec.ts`
- `apps/web/src/components/calendarGrid.test.tsx`
- `apps/web/src/pages/registerCalendar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-calendar-resize.md`
- `docs/customer/README.md`
- `docs/customer/calendar-resize.md`
- `docs/reference/relations-map.md`
