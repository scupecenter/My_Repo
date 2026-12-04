# FINAL-N4: Hub with a capital H in every English label

Spec note for PR #1199, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: FINAL-N4: Hub with a capital H in every English label
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/pages/dataHub.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
## Tests
- `apps/web/e2e/walk-datahub.spec.ts`
- `apps/web/src/pages/dataHub.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1199.md`
