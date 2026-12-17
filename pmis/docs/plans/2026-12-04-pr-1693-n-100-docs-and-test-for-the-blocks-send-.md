# Plan note for PR #1693: N-100: docs and test for the blocks_send photo switch (no second key)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1693-n-100-docs-and-test-for-the-blocks-send-.md`.

## Steps
1. Review the changed code listed in the spec note (0 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Restacked onto current main in wave 4 (replacement carrier); merge waits for exact-head CI and audit.
