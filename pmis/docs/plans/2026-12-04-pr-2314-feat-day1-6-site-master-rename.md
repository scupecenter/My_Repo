# PR 2314 plan: DAY1-6: rename the last Site 360 nav label to Site Master (en+ar), docs updated

Spec: docs/plans/specs/pr-2314-feat-day1-6-site-master-rename.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
