# PR 2123 plan: docs: the system is the reference for the Master layout and templates, not an Excel file (DAY1-1 step 2)

Spec: docs/plans/specs/pr-2123-day1-1-docs-system-reference.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
