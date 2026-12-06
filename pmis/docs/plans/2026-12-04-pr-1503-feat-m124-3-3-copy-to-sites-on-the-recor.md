# Plan note for PR #1503: feat(m124) 3/3: Copy to sites on the record drawer and row menu (web)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1503-feat-m124-3-3-copy-to-sites-on-the-recor.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1415_registers_copy_cap.sql, 1416_registers_copy_mark.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
