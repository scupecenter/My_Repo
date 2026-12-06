# Dashboard: classic burndown view in the progress curve card (EN/AR)

Spec note for PR #585, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Dashboard: classic burndown view in the progress curve card (EN/AR)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/lib/scurve.test.ts`
- `apps/web/src/lib/scurve.ts`
- `apps/web/src/pages/dashboardScurve.tsx`
## Tests
- `apps/web/e2e/dash-burndown.spec.ts`
- `apps/web/src/lib/scurve.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-dash-burndown.md`
