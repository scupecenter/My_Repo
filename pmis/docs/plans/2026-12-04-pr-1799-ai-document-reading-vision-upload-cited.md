# Plan note for PR #1799: AI document reading (vision, upload cited)

Extracted from the diff against `spec/ai-data-quality`. It adds no scope. Spec note: `specs/pr-1799-ai-document-reading-vision-upload-cited.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`spec/ai-data-quality`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
