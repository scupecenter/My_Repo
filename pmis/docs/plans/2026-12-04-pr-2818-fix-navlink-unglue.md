# PR 2818 plan: test(nav-layout): unglue the logs.system expect from the catalogue-count comment

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Spec: docs/plans/specs/pr-2818-fix-navlink-unglue.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.

## Done (verified 2026-12-09)

- spec docs/plans/specs/pr-2818-fix-navlink-unglue.md on main
- PR #2818 merged 2026-12-04
- components/navLayout.test.tsx
