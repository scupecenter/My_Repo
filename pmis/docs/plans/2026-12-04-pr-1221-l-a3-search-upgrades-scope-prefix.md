# Plan note for PR #1221: L-A3: search upgrades, scope prefix

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1221-l-a3-search-upgrades-scope-prefix.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the integration wave after exact-head checks and audit.

## Rollback
Revert the PR. No migration is involved.

## Status
Prepared for the integration wave; merging waits for exact-head checks and audit.
