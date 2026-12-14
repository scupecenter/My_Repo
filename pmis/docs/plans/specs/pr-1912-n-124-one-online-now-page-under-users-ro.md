# N-124: one Online now page under Users & Roles

Spec note for PR #1912, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-124: one Online now page under Users & Roles
- Base branch: `main`
- Size: 11 files changed, 55 insertions(+), 102 deletions(-)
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
- shows the device and sign-in method of a session, and rolls the row back when the server refuses (`apps/web/src/pages/phase3b.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/App.tsx`
- `apps/web/src/components/PeopleAdmin.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/mocks/logsWebData.ts`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
Tests:
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-n124-online-one-place.md`
