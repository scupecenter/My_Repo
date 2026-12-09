# Plan note for PR #1145: feat: inline edit of a file capture date in the documents list (E5 part 2, 0974)

Extracted from the diff against `feat/e5-inline-edit`. It adds no scope. Spec note: `specs/pr-1145-feat-inline-edit-of-a-file-capture-date-.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/e5-inline-edit`).

## Rollback
Revert the PR. The migration 0974_file_capture_edit.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
