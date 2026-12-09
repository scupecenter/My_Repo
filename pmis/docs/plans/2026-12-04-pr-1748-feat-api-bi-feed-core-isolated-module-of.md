# Plan note for PR #1748: feat(api): BI feed core, isolated module, off by default (m208, step 2 of 7)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1748-feat-api-bi-feed-core-isolated-module-of.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1701_bi_feed.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

## Done (verified 2026-12-09)

- PR #1748 MERGED (GraphQL-verified)
