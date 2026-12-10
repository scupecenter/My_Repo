# Plan note for PR #1723: LH-14 re-land: derive store mode (of #985, migration 1765)

Extracted from the diff against `feat/fr2-record-links-v2`. It adds no scope. Spec note: `specs/pr-1723-lh-14-re-land-derive-store-mode-of-985-m.md`.

## Steps
1. Review the changed code listed in the spec note (8 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr2-record-links-v2`).

## Rollback
Revert the PR. The migration 1765_derive_store_mode.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
