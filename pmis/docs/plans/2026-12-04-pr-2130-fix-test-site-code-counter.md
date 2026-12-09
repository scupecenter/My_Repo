# PR 2130 plan: Tests: counter instead of a random suffix for per-call codes (flaky duplicate site_code)

Spec: docs/plans/specs/pr-2130-fix-test-site-code-counter.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
