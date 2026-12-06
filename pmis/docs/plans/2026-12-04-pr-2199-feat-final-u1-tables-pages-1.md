# PR 2199 plan: FINAL-U1 pages batch 1: Delegation..Reconciliation on StandardTable

Spec: docs/plans/specs/pr-2199-feat-final-u1-tables-pages-1.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
