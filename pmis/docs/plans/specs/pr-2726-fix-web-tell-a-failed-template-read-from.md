# fix(web): tell a failed template read from a missing template on register pages

Spec note for PR #2726, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): tell a failed template read from a missing template on register pages
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/readStatesRegisterTpl.test.tsx`
## Tests
- `apps/web/src/pages/readStatesRegisterTpl.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-register-templates-error.md`
