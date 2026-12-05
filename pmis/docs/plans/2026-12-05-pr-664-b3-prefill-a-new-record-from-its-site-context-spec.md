# Plan: B3: prefill a new record from its site context (spec, draft)

Status: built and pushed as PR #664; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `spec/b3-prefill-from-context`; base: `main`.

## Steps as built
1. 3ac2351780 docs: spec for B3 Prefill new record from context (B3)
2. 9a71cf0975 app.module.ts: remove the duplicate identifiers the union merge left in the controllers/providers lists (first occurrence kept, no identifier lost, file parses)
3. a745ce8c48 HANDOVER row for #664

## Scope
- API files: 1; web files: 0; database files: 0; test files: 0; docs files: 2.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
