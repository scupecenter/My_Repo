# FINAL-U2 (calendars/timelines and maps batch): keep each shared view's layout choice per screen

Spec note for PR #1891, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-U2 (calendars/timelines and maps batch): keep each shared view's layout choice per screen
- Base branch: `main`
- Size: 16 files changed, 133 insertions(+), 13 deletions(-)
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
- ViewOptions: the calendar layout is kept per screen (`apps/web/src/components/viewOptions.test.tsx`)
- no screen key: the choice resets to month on the next visit, as before (`apps/web/src/components/viewOptions.test.tsx`)
- a screen key keeps the choice for that screen only (`apps/web/src/components/viewOptions.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/MyWorkCalendar.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/SitesCalendar.tsx`
- `apps/web/src/components/ViewOptions.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/Sites.tsx`
Tests:
- `apps/web/src/components/viewOptions.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-u2-cal-maps.md`
