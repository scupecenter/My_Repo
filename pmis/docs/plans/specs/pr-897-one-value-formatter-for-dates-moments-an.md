# One value formatter for dates, moments and numbers (R3-2 E2)

Spec note for PR #897, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: One value formatter for dates, moments and numbers (R3-2 E2)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/components/CalendarFeedSection.tsx`
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/ChartView.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DraftBar.tsx`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/HistoryDialog.tsx`
- `apps/web/src/components/MediaViewer.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/components/PrintSheet.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
## Tests
- `apps/web/src/lib/format.test.ts`
## Docs
