# feat(web): one shared No access state for hidden dashboard data (displ

Spec note for PR #1080, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): one shared No access state for hidden dashboard data (displ
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/NoAccess.test.tsx`
- `apps/web/src/components/NoAccess.tsx`
- `apps/web/src/components/SiteDismantle.tsx`
- `apps/web/src/components/SiteLinkedRecords.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/dashboardApprovals.tsx`
- `apps/web/src/pages/dashboardChanges.tsx`
- `apps/web/src/pages/dashboardL4.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPermits.tsx`
- `apps/web/src/pages/dashboardQuality.tsx`
## Tests
- `apps/web/src/components/NoAccess.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-shared-no-access.md`
