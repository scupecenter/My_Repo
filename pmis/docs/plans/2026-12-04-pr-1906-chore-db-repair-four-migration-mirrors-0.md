# Plan note for PR #1906: chore(db): repair four migration mirrors (0561, 0776, 1092, 1093)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1906-chore-db-repair-four-migration-mirrors-0.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 0 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 561_dashboard_share_links.sql, 776_prefill_from_last.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
