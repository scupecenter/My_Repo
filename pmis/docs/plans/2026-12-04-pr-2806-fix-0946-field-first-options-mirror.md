# PR 2806 plan: Mirror prisma 0946_field_first_options in db/sql (0946, N==N)

Spec: docs/plans/specs/pr-2806-fix-0946-field-first-options-mirror.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
