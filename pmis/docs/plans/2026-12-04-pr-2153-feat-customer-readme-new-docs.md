# PR 2153 plan: docs: README rows for the 16 new customer documents

Spec: docs/plans/specs/pr-2153-feat-customer-readme-new-docs.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
