# Plan note for PR #1049: feat(dashboard): SPI and CPI wording and band edges in Settings

Extracted from the diff against `feat/dash-spi-cpi`. It adds no scope. Spec note: `specs/pr-1049-feat-dashboard-spi-and-cpi-wording-and-b.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/dash-spi-cpi`).

## Rollback
Revert the PR. The migration 3818_dash_index_texts.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
