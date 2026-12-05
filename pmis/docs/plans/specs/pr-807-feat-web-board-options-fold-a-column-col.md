# feat(web): board options, fold a column, column totals, quick add (N-085, 0844, 0.15.844)

Spec note for PR #807, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): board options, fold a column, column totals, quick add (N-085, 0844, 0.15.844)
- Base branch: `main`
- Migration: 0844_board_extras 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/media.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/Board.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/boardFold.test.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/boardFold.test.tsx`
## Docs
