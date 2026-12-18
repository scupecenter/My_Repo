# PR 2162 plan: docs: HANDOVER row and Arabic changelog fragment for the CI timeout fix (#1995)

Spec: docs/plans/specs/pr-2162-docs-1995-timeout-60-handover.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
