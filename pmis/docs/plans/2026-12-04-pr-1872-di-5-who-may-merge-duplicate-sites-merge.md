# Plan note for PR #1872: DI-5: who may merge duplicate sites, merge log (re-land of #917, migration 1635)

Extracted from the diff against `di/feat/di5-dedupe-suggestions`. It adds no scope. Spec note: `specs/pr-1872-di-5-who-may-merge-duplicate-sites-merge.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`di/feat/di5-dedupe-suggestions`).

## Rollback
Revert the PR. The migration 1635_merge_gate.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
