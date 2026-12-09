# PR 2180 plan: Data reset: mark import batches as test data and narrow a reset to them (migration 4037, contract 0.15.4037)

Spec: docs/plans/specs/pr-2180-feat-data-reset-test-data.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
