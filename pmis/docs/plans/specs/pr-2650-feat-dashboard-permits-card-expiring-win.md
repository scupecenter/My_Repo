# feat(dashboard): permits-card expiring window as dashboard setting permit_expiring_days (2802, 0.15.2802)

Spec note for PR #2650, written in the verification pass from the diff against its base branch (feat/dash-ops-thresholds). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(dashboard): permits-card expiring window as dashboard setting permit_expiring_days (2802, 0.15.2802)
- Base branch: `feat/dash-ops-thresholds`
- Migration: 2802_dash_permit_expiring_days 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/dashboard/dashboard-ops.service.ts`
- `apps/api/src/dashboard/dashboard-settings.schema.ts`
- `apps/api/src/dashboard/dashboard-settings.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
## Tests
- `apps/api/test/dashboard-permit-expiring.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-04-dash-permit-expiring-days.md`
