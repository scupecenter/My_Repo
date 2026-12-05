# feat(web): settings gear on Users, Assignments and log pages

Spec note for PR #1084, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): settings gear on Users, Assignments and log pages
- Base branch: `main`
- Size: 12 files changed, 77 insertions(+), 6 deletions(-)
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
- settings gear: log pages (`apps/web/src/pages/logs/settingsGearLogs.test.tsx`)
- SystemLog shows the gear, tagged with its screen and linked to retention settings (`apps/web/src/pages/logs/settingsGearLogs.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/lib/screenSettings.ts`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/logs/FieldChanges.tsx`
- `apps/web/src/pages/logs/IntegrityRuns.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
- `apps/web/src/pages/logs/SystemLog.tsx`
Tests:
- `apps/web/src/pages/logs/settingsGearLogs.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-screen-settings-gear.md`
