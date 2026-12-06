# PR 2154 plan: Changelog fragment for the offline map tiles installer (merged #594)

Spec: docs/plans/specs/pr-2154-docs-594-map-tiles-fragment.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
