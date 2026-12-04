# Plan note for PR #1940: ENG-22: one holder and permission engine (audit + design, build in progress)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1940-eng-22-one-holder-and-permission-engine-.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 2970_holder_engine.sql, 2971_holder_wrappers.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
