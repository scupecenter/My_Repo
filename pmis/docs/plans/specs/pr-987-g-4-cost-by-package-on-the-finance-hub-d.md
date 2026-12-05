# G-4: cost by package on the Finance hub, derived (1062)

Spec note for PR #987, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: G-4: cost by package on the Finance hub, derived (1062)
- Base branch: `main`
- Migration: 1062_finance_cost_view 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/finance-hub/finance-hub.service.ts`
Web:
- `apps/web/src/api/financeHub.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
## Tests
- `apps/api/test/finance-hub.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/financeHub.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-g4-cost-card.md`
