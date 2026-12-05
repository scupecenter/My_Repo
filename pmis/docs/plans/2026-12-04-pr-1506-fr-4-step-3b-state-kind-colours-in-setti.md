# Plan note for PR #1506: FR-4 step 3b: state-kind colours in Settings, live on every chip

Extracted from the diff against `feat/fr4-convert-b`. It adds no scope. Spec note: `specs/pr-1506-fr-4-step-3b-state-kind-colours-in-setti.md`.

## Steps
1. Review the changed code listed in the spec note (71 runtime file(s), 14 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr4-convert-b`).

## Rollback
Revert the PR. The migration 1020_finance_aging_bands.sql, 1384_state_kind_colours.sql, 1494_site_compare.sql, 1621_header_aliases.sql, 2771_file_limits.sql, 2772_job_hours.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
