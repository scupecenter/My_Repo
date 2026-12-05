# Plan note for PR #1959: B2: computed material reconciliation per site, optional per-site BOQ, logged override

Extracted from the diff against `build/gr-5-material-reconciliation`. It adds no scope. Spec note: `specs/pr-1959-b2-computed-material-reconciliation-per-.md`.

## Steps
1. Review the changed code listed in the spec note (64 runtime file(s), 13 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/gr-5-material-reconciliation`).

## Rollback
Revert the PR. The migration 1494_site_compare.sql, 1621_header_aliases.sql, 2771_file_limits.sql, 2772_job_hours.sql, 3270_contract_baseline.sql, 3300_mat_recon_computed.sql, 3301_dash_contract_baseline.sql, 4533_mat_recon_variance_retro.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
