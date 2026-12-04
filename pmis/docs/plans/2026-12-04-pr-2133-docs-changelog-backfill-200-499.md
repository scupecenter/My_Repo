# PR 2133 plan: Backfill CHANGELOG entries for 20 merged PRs of 2026-11-27/28 (#200-#499 range check)

Spec: docs/plans/specs/pr-2133-docs-changelog-backfill-200-499.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
