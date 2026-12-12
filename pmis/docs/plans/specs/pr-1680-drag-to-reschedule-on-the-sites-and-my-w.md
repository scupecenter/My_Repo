# Drag to reschedule on the Sites and My Work calendars (N-061)

Spec note for PR #1680, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Drag to reschedule on the Sites and My Work calendars (N-061)
- Base branch: `main`
- Size: 8 files changed, 228 insertions(+), 10 deletions(-)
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
- en (5): body, confirm, cancel, saved, no_edit
- ar (5): body, confirm, cancel, saved, no_edit

## Tests added
- N-061 drag to reschedule (`apps/web/src/components/calendarMove.test.tsx`)
- Sites calendar: a drop asks for confirmation and saves the cell date through the task entry (`apps/web/src/components/calendarMove.test.tsx`)
- Sites calendar: a locked cell cannot be moved (the confirm step says so and saves nothing) (`apps/web/src/components/calendarMove.test.tsx`)
- My Work calendar: a drop asks for confirmation and saves the planned date of a task the caller may edit (`apps/web/src/components/calendarMove.test.tsx`)
- My Work calendar: a task the caller may not edit cannot be moved (`apps/web/src/components/calendarMove.test.tsx`)

## Files
Code:
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/MyWorkCalendar.tsx`
- `apps/web/src/components/SitesCalendar.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/components/calendarMove.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-calendar-drag-reschedule.md`
- `docs/customer/calendar-drag-reschedule.md`
