# Plan note for PR #1592: REN-1 item 3: Expiry list as a scheduled export (pack expiry, migration 1536)

Extracted from the diff against `spec/expiry-list`. It adds no scope. Spec note: `specs/pr-1592-ren-1-item-3-expiry-list-as-a-scheduled-.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`spec/expiry-list`).

## Rollback
Revert the PR. The migration 1501_status_update_teams_list.sql, 1536_expiry_export_pack.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
