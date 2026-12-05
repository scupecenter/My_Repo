# Plan note for PR #1140: HSE and quality hub on the company page, set in Settings

Extracted from the diff against `feat/contractor-hub`. It adds no scope. Spec note: `specs/pr-1140-hse-and-quality-hub-on-the-company-page-.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/contractor-hub`).

## Rollback
Revert the PR. The migration 1045_contractor_hub.sql, 1046_hse_hub.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
