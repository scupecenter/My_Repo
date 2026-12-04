# feat(web): table conversion batch 2 (TA-1, decR2-1)

Spec note for PR #1075, extracted from the diff against its base branch (`feat/table-cards`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): table conversion batch 2 (TA-1, decR2-1)
- Base branch: `feat/table-cards`
- Size: 12 files changed, 80 insertions(+), 101 deletions(-)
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
- none

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
Tests:
- `apps/web/e2e/screenshotsMsg.spec.ts`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-table-batch-2.md`
