# Plan note for PR #1437: L-Tree batch 1c: Settings > Screens switch for the Library side tree (migration 1371)

Extracted from the diff against `feat/library-tree-b1b`. It adds no scope. Spec note: `specs/pr-1437-l-tree-batch-1c-settings-screens-switch-.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/library-tree-b1b`).

## Rollback
Revert the PR. The migration 1371_ui_tree.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
