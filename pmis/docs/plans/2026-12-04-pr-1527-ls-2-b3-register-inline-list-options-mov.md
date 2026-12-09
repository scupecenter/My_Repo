# Plan note for PR #1527: LS-2 B3: register inline list options move to Settings catalogues

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1527-ls-2-b3-register-inline-list-options-mov.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1419_register_inline_list_catalogues.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
