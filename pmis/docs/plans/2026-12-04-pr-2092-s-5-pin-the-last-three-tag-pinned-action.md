# PR 2092 plan: pin the last three actions by commit

Spec: docs/plans/specs/pr-2092-s-5-pin-the-last-three-tag-pinned-action.md

1. Replace the three `@v4` references in `.github/workflows/ci.yml` with the commit hash and the version comment.
2. Add the Arabic changelog fragment.
3. CI is the check: the Playwright and RLS jobs must run to the end.

Rollback: revert the commit; the three actions go back to the `v4` tag.
