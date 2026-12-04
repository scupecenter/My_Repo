# Plan note for PR #1389: LH-3: merge follow in related panel and relations map, void warning (R3-18)

Extracted from the diff against `feat/lh3-merge-follow`. It adds no scope. Spec note: `specs/pr-1389-lh-3-merge-follow-in-related-panel-and-r.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/lh3-merge-follow`).

## Rollback
Revert the PR. The migration 1501_status_update_teams_list.sql, 1900_link_merge_follow_readers.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
