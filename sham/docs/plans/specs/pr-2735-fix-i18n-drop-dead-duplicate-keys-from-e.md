# fix(i18n): drop dead duplicate keys from en.json and ar.json

Spec note for PR #2735, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(i18n): drop dead duplicate keys from en.json and ar.json
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
## Tests
- `apps/web/src/i18n/noDupKeys.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-04-i18n-dup-keys.md`
