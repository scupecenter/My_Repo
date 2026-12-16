# Plan note for PR #1920: M3 Connect > Meetings: meetings behind meetings.features (2120)

Extracted from the diff against `m2-channels`. It adds no scope. Spec note: `specs/pr-1920-m3-connect-meetings-meetings-behind-meet.md`.

## Steps
1. Review the changed code listed in the spec note (22 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`m2-channels`).

## Rollback
Revert the PR. The migration 2120_meetings.sql, 2121_meeting_site_minutes.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
