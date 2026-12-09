# PR 2820 plan: DAY1-8: upload policy for rows that match an existing record (skip/update/create), per register and per upload

Spec: docs/plans/specs/pr-2820-feat-day1-8-import-existing-policy.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
