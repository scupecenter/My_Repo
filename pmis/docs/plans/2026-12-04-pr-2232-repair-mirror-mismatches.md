# PR 2232 plan: Repair the ten db/sql mirrors that differed from their applied migration (REPAIR-MIRROR-1)

Spec: docs/plans/specs/pr-2232-repair-mirror-mismatches.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
