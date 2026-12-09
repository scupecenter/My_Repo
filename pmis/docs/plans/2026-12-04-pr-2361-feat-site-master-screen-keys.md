# PR 2361 plan: DAY1-6 code part: web sends site-master-<menu> screen keys (saved views + filter builder)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Spec: docs/plans/specs/pr-2361-feat-site-master-screen-keys.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.

## Done (verified 2026-12-09)

- Changes landed as one PR: PR #2361 merged 2026-12-08; the site-master screen keys are sent for saved views and the filter builder (apps/web/src/lib/siteDataScreens.ts, apps/web/src/pages/Sites.tsx).
- CI green before the merge: PR #2361; apps/web/src/pages/siteWideView.test.tsx.
- Reviewer commit list in the spec: PR #2361.
