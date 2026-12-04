# feat(web): dashboard last updated, manual and automatic refresh (DB 5 and 7)

Spec note for PR #1044, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): dashboard last updated, manual and automatic refresh (DB 5 and 7)
- Base branch: `main`
- Size: 26 files changed, 249 insertions(+), 39 deletions(-)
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
- en (10): updated, updated_hint, now, now_hint, auto, auto_hint, off, every, extra_dash_card_stamps, extra_dash_card_stamps_hint
- ar (10): updated, updated_hint, now, now_hint, auto, auto_hint, off, every, extra_dash_card_stamps, extra_dash_card_stamps_hint

## Tests added
- Dashboard refresh (DB-5/7) (`apps/web/src/pages/dashboardRefresh.test.tsx`)
- is on every 5 minutes by default, never faster than 30 seconds, and skips the snapshot cards (`apps/web/src/pages/dashboardRefresh.test.tsx`)
- shows the last updated time, a refresh button and the period choice (`apps/web/src/pages/dashboardRefresh.test.tsx`)
- every card shows when its figures were last updated, and the per-device switch hides the stamps (DB-5) (`apps/web/src/pages/dashboardRefresh.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardActivity.tsx`
- `apps/web/src/pages/dashboardApprovals.tsx`
- `apps/web/src/pages/dashboardBits.tsx`
- `apps/web/src/pages/dashboardChanges.tsx`
- `apps/web/src/pages/dashboardCompare.tsx`
- `apps/web/src/pages/dashboardFinance.tsx`
- `apps/web/src/pages/dashboardL4.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPermits.tsx`
- `apps/web/src/pages/dashboardPhase.tsx`
- `apps/web/src/pages/dashboardPsTable.tsx`
- `apps/web/src/pages/dashboardQuality.tsx`
- `apps/web/src/pages/dashboardReadiness.tsx`
- `apps/web/src/pages/dashboardRefresh.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/dashboardScurve.tsx`
Tests:
- `apps/web/src/pages/dashboardRefresh.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-dashboard-refresh.md`
- `docs/changelog-fragments/2026-12-02-dashboard-card-stamps.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-refresh.md`
