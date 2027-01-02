# Plan note for PR #1936: N-132: photo stamp on a copy and in-app photo camera (migration 2570)

Extracted from the diff against `feat/q02-photo-qc`. It adds no scope. Spec note: `specs/pr-1936-n-132-photo-stamp-on-a-copy-and-in-app-p.md`.

## Steps
1. Review the changed code listed in the spec note (23 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/q02-photo-qc`).

## Rollback
Revert the PR. The migration 2570_photo_stamp.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
