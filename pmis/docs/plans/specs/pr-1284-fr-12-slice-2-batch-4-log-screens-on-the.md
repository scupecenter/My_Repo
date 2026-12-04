# FR-12 slice 2 batch 4: log screens on the shared table

Spec note for PR #1284, written in the verification pass from the diff against its base branch (feat/fr12-tablekit-3). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: FR-12 slice 2 batch 4: log screens on the shared table
- Base branch: `feat/fr12-tablekit-3`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
- `apps/web/src/pages/logs/logsTable.test.tsx`
- `apps/web/src/pages/logs/p9.test.tsx`
## Tests
- `apps/web/src/pages/logs/logsTable.test.tsx`
- `apps/web/src/pages/logs/p9.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-fr12-s2-b4.md`
