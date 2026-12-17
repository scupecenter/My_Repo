# fix(web): register column delete dialog shows an error with retry when the impact preview fails

Spec note for PR #2688, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): register column delete dialog shows an error with retry when the impact preview fails
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/GridColumnAdmin.tsx`
- `apps/web/src/components/GridColumnAdmin.test.tsx` (loaded and failed impact preview)
## Tests
## Docs
- `docs/changelog-fragments/2026-12-04-grid-column-impact-error.md`
