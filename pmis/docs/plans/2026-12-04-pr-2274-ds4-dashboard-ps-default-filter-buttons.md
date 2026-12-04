# PR 2274 plan: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Spec: docs/plans/specs/pr-2274-ds4-dashboard-ps-default-filter-buttons.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
