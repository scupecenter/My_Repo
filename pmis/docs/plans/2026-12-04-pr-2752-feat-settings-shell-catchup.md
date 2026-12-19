# PR 2752 plan: feat(web): one page shell for Settings: breadcrumbs, description, anchors, sticky Save/Discard (SL-2)

Spec: docs/plans/specs/pr-2752-feat-settings-shell-catchup.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
