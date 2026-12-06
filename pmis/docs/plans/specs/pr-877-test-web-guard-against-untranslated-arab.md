# test(web): guard against untranslated Arabic values (plural keys verified, nothing to delete)

Spec note for PR #877, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: test(web): guard against untranslated Arabic values (plural keys verified, nothing to delete)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
Web:
## Tests
- `apps/web/src/i18n/arUntranslated.test.ts`
## Docs
