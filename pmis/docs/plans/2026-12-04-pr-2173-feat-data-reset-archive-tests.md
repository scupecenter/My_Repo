# PR 2173 plan: test(data-reset): archive keep_90, expiry/purge 410 and build failure on a real database

Spec: docs/plans/specs/pr-2173-feat-data-reset-archive-tests.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
