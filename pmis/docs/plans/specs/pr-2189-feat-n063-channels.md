# PR 2189: feat(integrations): messenger channels on the outbound engine (N-063, migration 1660)

Status: built in this draft PR (branch `feat/n063-channels`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- docs only

Migrations touched: 0.

## Commits
- N-063 channels: drop the duplicate pair 1252/1253 and its code, docs and fragments; #1512 carries them as 3813/3814 (avoids a double migration on merge)
- migration 1661_notification_to_recipient -> 1253_notification_to_recipient: renumber off the colliding number (main and the larger stack keep 1661); sql and prisma mirror byte-identical; relayed via Main 01:31 EET
- migration 1660_notification_channels -> 1252_notification_channels: renumber off the colliding number (main and the larger stack keep 1660); sql and prisma mirror byte-identical; relayed via Main 01:31 EET
- N-063: test that an invalid phone gets no delivery and a valid one is normalised
- N-063 rebuild: port send-to-recipient (mig 1661), Channels card, personal opt-out from #1483/#1491 onto the 1660 build; docs and contract renumbered
- docs(N-063): HANDOVER row, changelog fragment, spec status for the channels build
- feat(integrations): messenger channels on the outbound engine (N-063, migration 1660)

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
