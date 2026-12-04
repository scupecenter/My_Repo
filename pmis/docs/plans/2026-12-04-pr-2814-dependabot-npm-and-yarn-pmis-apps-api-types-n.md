# PR 2814 plan: chore(deps-dev): bump @types/node in /pmis/apps/api

Spec: docs/plans/specs/pr-2814-dependabot-npm-and-yarn-pmis-apps-api-types-n.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
