# Plan note for PR #1796: AI summarize feature (task status of one site)

Extracted from the diff against `spec/ai-draft-text`. It adds no scope. Spec note: `specs/pr-1796-ai-summarize-feature-task-status-of-one-.md`.

## Steps
1. Review the changed code listed in the spec note (9 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`spec/ai-draft-text`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
