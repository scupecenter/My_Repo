# feat(web): R3-1 family 5, messages, daily plan, profile and notification preference fields use the field-type library

Spec note for PR #1837, extracted from the diff against its base branch (`feat/r3-1-entity-forms`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): R3-1 family 5, messages, daily plan, profile and notification preference fields use the field-type library
- Base branch: `feat/r3-1-entity-forms`
- Size: 8 files changed, 344 insertions(+), 75 deletions(-)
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
- none

## Files
Code:
- `apps/web/src/components/NotificationPersonalCard.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/Profile.tsx`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-12-02-r3-1-messages-plan-profile-forms.md`
- `docs/changelog-fragments/2026-12-03-r3-1-rollout-list.md`
