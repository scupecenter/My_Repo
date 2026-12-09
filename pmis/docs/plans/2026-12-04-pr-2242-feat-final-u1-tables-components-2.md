# PR 2242 plan: FINAL-U1 components batch 2 (wip): Dashboard counters stages, swap/relocation and regions tables on StandardTa

Spec: docs/plans/specs/pr-2242-feat-final-u1-tables-components-2.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
