# feat(web): one tabbed site header card and a copyable site summary (N-006, N-073, 0843, 0.15.843)

Spec note for PR #808, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): one tabbed site header card and a copyable site summary (N-006, N-073, 0843, 0.15.843)
- Base branch: `main`
- Migration: 0843_share_summary 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/ShareSummaryCard.tsx`
- `apps/web/src/components/SiteHeaderCard.tsx`
- `apps/web/src/components/SiteShareButton.tsx`
- `apps/web/src/lib/siteShare.test.ts`
- `apps/web/src/lib/siteShare.ts`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/siteHeaderCard.test.tsx`
- `apps/web/src/pages/sitePhases.test.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/api/test/ui-features.test.ts.808`
- `apps/web/src/lib/siteShare.test.ts`
- `apps/web/src/pages/siteHeaderCard.test.tsx`
- `apps/web/src/pages/sitePhases.test.tsx`
## Docs
