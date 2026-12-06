# feat(lists): Group by on Approvals, Daily Plan, Workload, Site snags

Spec note for PR #1169, written in the verification pass from the diff against its base branch (feat/view-set). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(lists): Group by on Approvals, Daily Plan, Workload, Site snags
- Base branch: `feat/view-set`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/GroupBy.test.tsx`
- `apps/web/src/components/GroupBy.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Workload.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/GroupBy.test.tsx`
## Docs
