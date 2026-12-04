# PR 2801 plan: chore(i18n): remove the duplicate keys whose values are identical (reply, na_short, na_hint, empty_filtered)

Spec: docs/plans/specs/pr-2801-chore-i18n-dedupe-duplicate-keys.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
