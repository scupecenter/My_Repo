# Plan note for PR #1803: feat(bi): one masking list for the AI context and the BI feed, sensitive fields seeded masked (m208)

Extracted from the diff against `feat/m208-bi-tombstones`. It adds no scope. Spec note: `specs/pr-1803-feat-bi-one-masking-list-for-the-ai-cont.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/m208-bi-tombstones`).

## Rollback
Revert the PR. The migration 1843_masked_fields.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
