# PR 2165 plan: docs: HANDOVER row and Arabic changelog fragment for the README marker cleanup (#2004)

Spec: docs/plans/specs/pr-2165-docs-2004-readme-marker-docs.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
