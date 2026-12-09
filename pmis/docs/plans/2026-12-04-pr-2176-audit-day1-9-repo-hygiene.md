# PR 2176 plan: LICENSE: drop 'confidential', keep All rights reserved (DAY1-9, decision 47)

Spec: docs/plans/specs/pr-2176-audit-day1-9-repo-hygiene.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
