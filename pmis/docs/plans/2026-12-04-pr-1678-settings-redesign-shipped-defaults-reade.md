# Plan note for PR #1678: Settings redesign: shipped-defaults reader, migration 1624 (re-land of the unique part of #1395)

Extracted from the diff against `sr/phase6-layout`. It adds no scope. Spec note: `specs/pr-1678-settings-redesign-shipped-defaults-reade.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`sr/phase6-layout`).

## Rollback
Revert the PR. The migration 1624_settings_defaults.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
