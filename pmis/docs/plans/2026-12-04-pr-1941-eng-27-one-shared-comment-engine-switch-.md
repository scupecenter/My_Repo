# Plan note for PR #1941: ENG-27: one shared comment engine (switch off by default)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1941-eng-27-one-shared-comment-engine-switch-.md`.

## Steps
1. Review the changed code listed in the spec note (14 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 3120_comment_engine_switch.sql, 3121_comment_engine.sql, 3122_comment_system_note.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
