# Plan note for PR #1978: R-3 A: register completeness (supplier on order, GECOL account, insurance expiry, incident authority fields, change impact)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1978-r-3-a-register-completeness-supplier-on-.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 3670_r3a_register_completeness.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
