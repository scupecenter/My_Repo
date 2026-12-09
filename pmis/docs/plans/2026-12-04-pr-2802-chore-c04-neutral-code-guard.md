# PR 2802 plan: chore(ci): widen the neutral-name guard to code and db mirrors (C-04)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Spec: docs/plans/specs/pr-2802-chore-c04-neutral-code-guard.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.

## Done (verified 2026-12-09)

- PR #2802 MERGED (GraphQL-verified)
