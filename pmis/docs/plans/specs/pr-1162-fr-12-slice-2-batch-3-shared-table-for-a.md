# FR-12 slice 2 batch 3: shared table for Announcement responses, As-built items

Spec note for PR #1162, extracted from the diff against its base branch (`feat/fr12-tablekit-2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 3: shared table for Announcement responses, As-built items
- Base branch: `feat/fr12-tablekit-2`
- Size: 11 files changed, 82 insertions(+), 43 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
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
- As-built items on the shared table (`apps/web/src/pages/AsBuiltItems.table.test.tsx`)
- lists the items as table rows (`apps/web/src/pages/AsBuiltItems.table.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/AsBuiltItems.tsx`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/pages/AsBuiltItems.table.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr12-s2-b3.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/specs/fr12-tablekit-batch-3.md`
