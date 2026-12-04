# Loading state: 4 more Settings cards off the blank gap (stacked on #2441)

Spec note for PR #2684, written in the verification pass from the diff against its base branch (feat/loading-state). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Loading state: 4 more Settings cards off the blank gap (stacked on #2441)
- Base branch: `feat/loading-state`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/settings/CustomWidgets.tsx`
- `apps/web/src/pages/settings/FinanceReadersPanel.tsx`
- `apps/web/src/pages/settings/OtherReminders.tsx`
- `apps/web/src/pages/settings/TargetPolicyPanel.tsx`
- `apps/web/src/pages/settings/loadingFallbackPanels.test.tsx`
- `apps/web/src/pages/settings/loadingState.test.ts`
## Tests
- `apps/web/src/pages/settings/loadingFallbackPanels.test.tsx`
- `apps/web/src/pages/settings/loadingState.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-04-loading-state-null-cards.md`
