# PR 2163 plan: Re-land warranty/DLP expiry radar seed (migration 1236, mirror 1235) with test and fragment

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

## Done (verified 2026-12-09)

Spec: docs/plans/specs/pr-2163-build-warranty-dlp-radar-reland.md

1. Land the changes listed in the spec as one draft PR.
2. CI is the check (typecheck, API and web tests, DB security cases where present). Merge waits for green CI.
3. Reviewer reads the commit list in the spec and the diff.

Rollback: revert the PR; migrations in it are numbered and idempotent where noted in the code.
