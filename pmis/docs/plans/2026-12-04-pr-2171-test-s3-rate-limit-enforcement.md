# PR 2171 plan: test(S-3): 429 enforcement tests for search, export and import, and nginx rate-limit zone check

Spec: docs/plans/specs/pr-2171-test-s3-rate-limit-enforcement.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
