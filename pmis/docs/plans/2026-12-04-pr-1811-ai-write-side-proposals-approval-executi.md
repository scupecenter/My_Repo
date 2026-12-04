# Plan note for PR #1811: AI write side: proposals, approval, execution as the user (migration 2020)

Extracted from the diff against `spec/ai-masking`. It adds no scope. Spec note: `specs/pr-1811-ai-write-side-proposals-approval-executi.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`spec/ai-masking`).

## Rollback
Revert the PR. The migration 2020_ai_write.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
