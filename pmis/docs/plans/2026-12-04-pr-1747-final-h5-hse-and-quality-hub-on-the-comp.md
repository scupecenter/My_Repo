# Plan note for PR #1747: FINAL-H5: HSE and quality hub on the company page (re-land of #1140 on #1745)

Extracted from the diff against `build/contractor-hub-reland`. It adds no scope. Spec note: `specs/pr-1747-final-h5-hse-and-quality-hub-on-the-comp.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/contractor-hub-reland`).

## Rollback
Revert the PR. The migration 1769_hse_hub.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
