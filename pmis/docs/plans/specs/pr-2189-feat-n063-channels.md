# PR 2189: feat(integrations): messenger channels on the outbound engine (N-063, migration 1660)

Status: built in this draft PR (branch `feat/n063-channels`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- N-063 channels: drop the duplicate pair 1252/1253 and its code, docs and fragments; #1512 carries them as 3813/3814 (avoids a double migration on merge)
- migration 1661_notification_to_recipient -> 1253_notification_to_recipient: renumber off the colliding number (main and the larger stack keep 1661); sql and prisma mirror byte-identical; relayed via Main 01:31 EET
- migration 1660_notification_channels -> 1252_notification_channels: renumber off the colliding number (main and the larger stack keep 1660); sql and prisma mirror byte-identical; relayed via Main 01:31 EET
- N-063: test that an invalid phone gets no delivery and a valid one is normalised
- N-063 rebuild: port send-to-recipient (mig 1661), Channels card, personal opt-out from #1483/#1491 onto the 1660 build; docs and contract renumbered
- docs(N-063): HANDOVER row, changelog fragment, spec status for the channels build
- feat(integrations): messenger channels on the outbound engine (N-063, migration 1660)

## Where it changes
Web screens and components:
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/pages/settings/OutboundChannelsCard.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`

API code:
- `apps/api/src/integrations/channels.ts`
- `apps/api/src/integrations/outbound.controller.ts`
- `apps/api/src/integrations/outbound.schema.ts`
- `apps/api/src/integrations/outbound.service.ts`
- `apps/api/src/notifications/notification-personal.service.ts`

Migrations:
- `apps/api/prisma/migrations/1252_notification_channels/migration.sql`
- `apps/api/prisma/migrations/1253_notification_to_recipient/migration.sql`
- `apps/api/prisma/migrations/1660_notification_channels/migration.sql`
- `apps/api/prisma/migrations/1661_notification_to_recipient/migration.sql`
- `db/sql/1252_notification_channels.sql`
- `db/sql/1253_notification_to_recipient.sql`
- and 3 more

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/api/test/notification-channels.test.ts`
- `apps/api/test/outbound-adapters.test.ts`
- `apps/web/src/lib/unsavedGuardCoverage.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/outboundSettings.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
