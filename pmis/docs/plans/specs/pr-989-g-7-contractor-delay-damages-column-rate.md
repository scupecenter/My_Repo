# G-7: contractor delay damages column (rate in Settings)

Spec note for PR #989, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: G-7: contractor delay damages column (rate in Settings)
- Base branch: `main`
- Migration: 1063_delay_damages_rate 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/contractors/contractor-performance.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/contractorPerformance.test.tsx`
- `apps/web/src/pages/settings/ContractorPerfThresholds.tsx`
## Tests
- `apps/web/src/pages/contractorPerformance.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-g7-delay-damages.md`
