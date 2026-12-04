# FR-12 slice 2 batch 4: log screens on the shared table

Spec note for PR #1284, extracted from the diff against its base branch (`feat/fr12-tablekit-3`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 4: log screens on the shared table
- Base branch: `feat/fr12-tablekit-3`
- Size: 12 files changed, 142 insertions(+), 68 deletions(-)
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
- Log screens on the shared table (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists job runs as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists deployments as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists the mail outbox as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists the activity report users as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/pages/logs/logsTable.test.tsx`
- `apps/web/src/pages/logs/p9.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr12-s2-b4.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
