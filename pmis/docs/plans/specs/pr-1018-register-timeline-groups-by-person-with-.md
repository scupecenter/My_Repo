# Register timeline groups by person with load per person (R2-7)

Spec note for PR #1018, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Register timeline groups by person with load per person (R2-7)
- Base branch: `main`
- Size: 10 files changed, 172 insertions(+), 17 deletions(-)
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
- en (7): note_records, group_by, group_none, no_person, person_records, person_active, person_peak
- ar (7): note_records, group_by, group_none, no_person, person_records, person_active, person_peak

## Tests added
- R2-7 timeline by person (`apps/web/src/components/RegisterTimelinePerson.test.tsx`)
- draws the plain timeline until a person field is chosen (`apps/web/src/components/RegisterTimelinePerson.test.tsx`)
- groups the rows under each person, those without a person last (`apps/web/src/components/RegisterTimelinePerson.test.tsx`)
- ignores a person field the register does not have, and the picker switches it on (`apps/web/src/components/RegisterTimelinePerson.test.tsx`)
- R2-7: timeline by person (`apps/web/src/lib/timeline.test.ts`)
- orders people by name and puts rows without a person last (`apps/web/src/lib/timeline.test.ts`)
- counts the rows open today and the peak overlap (`apps/web/src/lib/timeline.test.ts`)
- spans that only touch the day after do not overlap (`apps/web/src/lib/timeline.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/timeline.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/components/RegisterTimelinePerson.test.tsx`
- `apps/web/src/lib/timeline.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-timeline-by-person.md`
