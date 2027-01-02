# Plan note for PR #1214: FR-12 slice 3: table layouts kept on the server

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1214-fr-12-slice-3-table-layouts-kept-on-the-.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 202701021406_user_screen_layouts.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
