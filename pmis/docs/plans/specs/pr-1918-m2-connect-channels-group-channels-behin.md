# M2 Connect > Channels: group channels behind channels.features (2110, 0.15.2110)

Spec note for PR #1918, extracted from the diff against its base branch (`m1-open-messaging`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M2 Connect > Channels: group channels behind channels.features (2110, 0.15.2110)
- Base branch: `m1-open-messaging`
- Size: 28 files changed, 2632 insertions(+), 29 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2110_msg_channels.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/channels-features (`apps/api/src/messages/channels-settings.controller.ts`)
- PUT /settings/channels-features (`apps/api/src/messages/channels-settings.controller.ts`)
- GET /channels/features (`apps/api/src/messages/messages.controller.ts`)
- POST /channels (`apps/api/src/messages/messages.controller.ts`)
- POST /threads/:id/members (`apps/api/src/messages/messages.controller.ts`)
- DELETE /threads/:id/members/:userId (`apps/api/src/messages/messages.controller.ts`)
- POST /threads/:id/leave (`apps/api/src/messages/messages.controller.ts`)
- PATCH /threads/:id (`apps/api/src/messages/messages.controller.ts`)
- POST /threads/:id/archive (`apps/api/src/messages/messages.controller.ts`)
- PUT /threads/:id/prefs (`apps/api/src/messages/messages.controller.ts`)

## Contract paths added
- /messages/channels
- /messages/channels/features
- /messages/threads/{thread_id}/members
- /messages/threads/{thread_id}/members/{user_id}
- /messages/threads/{thread_id}/leave
- /messages/threads/{thread_id}/archive
- /messages/threads/{thread_id}/prefs
- /settings/channels-features

## Schema models added
- none

## Settings keys referenced
- cset.title
- cset.note
- cset.enabled
- cset.enabled_note
- cset.membership
- cset.max_members
- cset.member_add
- cset.member_add_creator
- cset.member_add_any
- cset.lifecycle
- cset.rename
- cset.rename_note
- cset.archive
- cset.archive_note
- threads.updated
- threads.never
- threads.readonly
- common.save
- settings.audited
- cset.confirm

## Strings added (key names)
- en (32): section_connect_channels, new, create, new_hint, members, members_count, members_count_other, badge, archived, archived_note, creator, add, remove, rename, archive, unarchive, leave, mute, unmute, title, note, enabled, enabled_note, membership, max_members
- ar (32): section_connect_channels, new, create, new_hint, members, members_count, members_count_other, badge, archived, archived_note, creator, add, remove, rename, archive, unarchive, leave, mute, unmute, title, note, enabled, enabled_note, membership, max_members

## Tests added
- the channels.features switch (M2) (`apps/api/test/messages-channels.test.ts`)
- is off by default: creating a channel is refused, the features read shows enabled false (`apps/api/test/messages-channels.test.ts`)
- creates a channel with at least two other members; one is not enough; a stranger cannot read it (`apps/api/test/messages-channels.test.ts`)
- membership: the creator adds, a plain member cannot add under creator_admin, removal and leave end access at once (`apps/api/test/messages-channels.test.ts`)
- rename and archive are creator doors; an archived channel is read only until restored (`apps/api/test/messages-channels.test.ts`)
- mute is per user and skips the muted member in reply notifications (`apps/api/test/messages-channels.test.ts`)
- settings: admin-only write with reason, If-Match and audit; a member cap is enforced on add (`apps/api/test/messages-channels.test.ts`)
- member_add any_member lets every member add (`apps/api/test/messages-channels.test.ts`)
- connect channels (M2) (`apps/web/src/pages/connectChannels.test.tsx`)
- hides the new-channel button while channels are off (`apps/web/src/pages/connectChannels.test.tsx`)
- creates a channel and shows the channel bar with its members (`apps/web/src/pages/connectChannels.test.tsx`)
- adds and removes a member (the creator stays) (`apps/web/src/pages/connectChannels.test.tsx`)
- renames, archives (read only) and restores a channel (`apps/web/src/pages/connectChannels.test.tsx`)
- mutes and unmutes the channel for me (`apps/web/src/pages/connectChannels.test.tsx`)
- lists channels once with a member count in the thread list (`apps/web/src/pages/connectChannels.test.tsx`)
- lets an admin turn channels on in Settings with a reason (`apps/web/src/pages/connectChannels.test.tsx`)
- shows the settings read-only without the admin right (`apps/web/src/pages/connectChannels.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2110_msg_channels/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/messages/channels-settings.controller.ts`
- `apps/api/src/messages/messages.controller.ts`
- `apps/api/src/messages/messages.service.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/api/msg.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.org.ts`
- `apps/web/src/mocks/orgData.ts`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/settings/ChannelsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2110_msg_channels.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/messages-channels.test.ts`
- `apps/web/src/pages/connectChannels.test.tsx`
- `apps/web/src/pages/settingsRedirects.test.tsx`
- `tests/db-security/cases/62_msg_channels.sql`
Docs:
- `docs/changelog-fragments/2026-12-02-m2-connect-channels.md`
