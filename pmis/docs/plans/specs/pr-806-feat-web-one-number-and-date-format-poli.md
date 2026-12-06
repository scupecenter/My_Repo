# feat(web): one number and date format policy (N-012, N-060, 0841, 0.15.841)

Spec note for PR #806, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): one number and date format policy (N-012, N-060, 0841, 0.15.841)
- Base branch: `main`
- Migration: 0841_format_policy 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/components/CalendarFeedSection.tsx`
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/ChartView.tsx`
- `apps/web/src/components/DraftBar.tsx`
- `apps/web/src/components/HistoryDialog.tsx`
- `apps/web/src/components/MediaViewer.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/components/PrintSheet.tsx`
- `apps/web/src/components/RegisterViews.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/lib/dashFormat.test.ts`
- `apps/web/src/lib/format.test.ts`
- `apps/web/src/pages/settings/formatCard.test.tsx`
## Docs
