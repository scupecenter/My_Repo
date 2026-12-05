# Plan note for PR #1939: ENG-21: one shared EXIF reader for every photo path

Extracted from the diff against `build/n132-photo-stamp`. It adds no scope. Spec note: `specs/pr-1939-eng-21-one-shared-exif-reader-for-every-.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/n132-photo-stamp`).

## Rollback
Revert the PR. The migration 2950_exif_reader.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
