# PR 2807 plan: S-3 (migration 0912): ops limits rate.export_per_minute (10), rate.import_per_minute (10), rate.search_per_min

Spec: docs/plans/specs/pr-2807-feat-heavy-rate-limits.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
