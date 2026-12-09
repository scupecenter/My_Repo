# feat(web): one shared No access state for hidden dashboard data (display only)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Spec note for PR #1080, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): one shared No access state for hidden dashboard data (display only)
- Base branch: `main`
- Size: 19 files changed, 90 insertions(+), 5 deletions(-)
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
- en (1): line
- ar (1): line

## Tests added
- NoAccess (`apps/web/src/components/NoAccess.test.tsx`)
- shows the one line with the caller test id, as a note (`apps/web/src/components/NoAccess.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/NoAccess.tsx`
- `apps/web/src/components/SiteDismantle.tsx`
- `apps/web/src/components/SiteLinkedRecords.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/dashboardApprovals.tsx`
- `apps/web/src/pages/dashboardChanges.tsx`
- `apps/web/src/pages/dashboardL4.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPermits.tsx`
- `apps/web/src/pages/dashboardQuality.tsx`
- `apps/web/src/pages/dashboardReadiness.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
Tests:
- `apps/web/src/components/NoAccess.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-shared-no-access.md`

## Done (verified 2026-12-09)

#1080 merged; components/NoAccess.tsx + NoAccess.test.tsx on main; fragment 2026-12-03-shared-no-access.md
