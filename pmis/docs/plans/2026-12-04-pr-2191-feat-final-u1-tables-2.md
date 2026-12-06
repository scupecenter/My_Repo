# PR 2191 plan: FINAL-U1 batch 2: as-built items, companies onboarding, score ranking, contractor performance and mismatch on 

Spec: docs/plans/specs/pr-2191-feat-final-u1-tables-2.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
