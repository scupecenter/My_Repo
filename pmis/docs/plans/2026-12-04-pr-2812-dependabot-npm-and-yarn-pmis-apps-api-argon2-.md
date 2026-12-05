# PR 2812 plan: chore(deps): bump argon2 from 0.45.1 to 0.45.2 in /pmis/apps/api

Spec: docs/plans/specs/pr-2812-dependabot-npm-and-yarn-pmis-apps-api-argon2-.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
