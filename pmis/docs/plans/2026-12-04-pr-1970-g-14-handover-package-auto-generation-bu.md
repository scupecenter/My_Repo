# Plan note for PR #1970: G-14: handover package auto-generation (built: migration 3621-3639, runner, settings, package panel)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1970-g-14-handover-package-auto-generation-bu.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 3621_handover_autogen.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
