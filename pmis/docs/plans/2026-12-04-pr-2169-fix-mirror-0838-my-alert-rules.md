# PR 2169 plan: feat(settings): Automation centre over the alert rules (migration 0612, contract 0.15.473)

Spec: docs/plans/specs/pr-2169-fix-mirror-0838-my-alert-rules.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
