# PR 2803 plan: docs(c02): phase-2 documents consolidation + dead web exports guard in CI

Spec: docs/plans/specs/pr-2803-chore-c02-phase2-docs-guard.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
