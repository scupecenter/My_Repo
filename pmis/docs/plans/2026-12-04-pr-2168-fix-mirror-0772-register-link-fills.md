# PR 2168 plan: Rename db/sql mirror to 0772_register_link_fills.sql to match its migration (byte-identical)

Spec: docs/plans/specs/pr-2168-fix-mirror-0772-register-link-fills.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
