# dashboard: size of the big numbers (DB-P2)

Spec note for PR #1201, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: dashboard: size of the big numbers (DB-P2)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/lib/dashPrefs.test.ts`
- `apps/web/src/lib/dashPrefs.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardView.test.tsx`
## Tests
- `apps/web/src/lib/dashPrefs.test.ts`
- `apps/web/src/pages/dashboardView.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-dbp2-number-size.md`
