# Plan note for PR #1918: M2 Connect > Channels: group channels behind channels.features (2110, 0.15.2110)

Extracted from the diff against `m1-open-messaging`. It adds no scope. Spec note: `specs/pr-1918-m2-connect-channels-group-channels-behin.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`m1-open-messaging`).

## Rollback
Revert the PR. The migration 2110_msg_channels.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
