# Plan note for PR #1187: MO-5 part 2: list motion on register tables and wide tables

Extracted from the diff against `feat/list-motion`. It adds no scope. Spec note: `specs/pr-1187-mo-5-part-2-list-motion-on-register-tabl.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/list-motion`).

## Rollback
Revert the PR. The migration 1069_list_motion.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
