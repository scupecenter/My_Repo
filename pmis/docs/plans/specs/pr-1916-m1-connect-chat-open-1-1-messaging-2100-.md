# M1 Connect > Chat: open 1:1 messaging (8056, 0.15.8056)

Spec note for PR #1916, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M1 Connect > Chat: open 1:1 messaging (8056, 0.15.8056)
- Base branch: `main`
- Size: 29 files changed, 3341 insertions(+), 66 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 8056_msg_open.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /features (`apps/api/src/messages/messages.controller.ts`)
- GET /search (`apps/api/src/messages/messages.controller.ts`)
- POST /uploads (`apps/api/src/messages/messages.controller.ts`)
- GET /attachments/:id/download (`apps/api/src/messages/messages.controller.ts`)
- PATCH /:id (`apps/api/src/messages/messages.controller.ts`)
- DELETE /:id (`apps/api/src/messages/messages.controller.ts`)
- POST /:id/forward (`apps/api/src/messages/messages.controller.ts`)
- POST /:id/read (`apps/api/src/messages/messages.controller.ts`)
- GET /settings/messaging-features (`apps/api/src/messages/messaging-settings.controller.ts`)
- PUT /settings/messaging-features (`apps/api/src/messages/messaging-settings.controller.ts`)

## Contract paths added
- /messages/features
- /messages/search
- /messages/uploads
- /messages/attachments/{attachment_id}/download
- /messages/{message_id}
- /messages/{message_id}/forward
- /messages/{message_id}/read
- /settings/messaging-features

## Schema models added
- none

## Settings keys referenced
- mset.title
- mset.note
- mset.enabled
- mset.enabled_note
- mset.read
- mset.read_note
- mset.attachments
- mset.att_count
- mset.att_max_mb
- mset.att_types
- mset.att_types_note
- mset.links
- mset.links_enabled
- mset.links_max
- mset.editing
- mset.edit_enabled
- mset.edit_window
- mset.del_enabled
- mset.del_window
- mset.fwd
- mset.fwd_note
- mset.composing
- mset.body_max
- mset.recipient_display
- mset.recipient_display_note
- mset.rd_emp
- mset.rd_email
- threads.updated
- threads.never
- threads.readonly
- and 3 more

## Strings added (key names)
- en (56): section_connect_messaging, tab_connect, index_connect, title, note, chat, mail, meetings, calls, attendance, enabled, enabled_note, read, read_note, attachments, att_count, att_max_mb, att_types, att_types_note, links, links_enabled, links_max, editing, edit_enabled, edit_window
- ar (56): section_connect_messaging, tab_connect, index_connect, title, note, chat, mail, meetings, calls, attendance, enabled, enabled_note, read, read_note, attachments, att_count, att_max_mb, att_types, att_types_note, links, links_enabled, links_max, editing, edit_enabled, edit_window

## Tests added
- the messaging.features switch (M1) (`apps/api/test/messages-open.test.ts`)
- is off by default: the direct-manager rule stands, open is false, and the settings screen is admin-only (`apps/api/test/messages-open.test.ts`)
- a System Admin turns it on with a reason and If-Match; then any user can write to any user, audited (`apps/api/test/messages-open.test.ts`)
- open messaging behaviors (module on) (`apps/api/test/messages-open.test.ts`)
- edit keeps the old text in message_versions and shows edited_at; only the author edits; the window is enforced (`apps/api/test/messages-open.test.ts`)
- delete leaves a tombstone with an empty preview; the text stays in the record (`apps/api/test/messages-open.test.ts`)
- forward starts a thread with the new person and names the first message (`apps/api/test/messages-open.test.ts`)
- attachments: upload is pending until claimed, the recipient sees the chip, a stranger cannot open the file (`apps/api/test/messages-open.test.ts`)
- record links ride the message as snapshot chips (`apps/api/test/messages-open.test.ts`)
- search finds a body word only in my own threads (`apps/api/test/messages-open.test.ts`)
- read state: opening the thread marks my messages seen for the other side (`apps/api/test/messages-open.test.ts`)
- connect chat (M1) (`apps/web/src/pages/connectChat.test.tsx`)
- hides the M1 extras while the module is off (`apps/web/src/pages/connectChat.test.tsx`)
- edits my own message inside the window and marks it edited (`apps/web/src/pages/connectChat.test.tsx`)
- deletes my own message to a tombstone after a confirm (`apps/web/src/pages/connectChat.test.tsx`)
- forwards a message to a new thread and names it as forwarded (`apps/web/src/pages/connectChat.test.tsx`)
- finds a message with the search and opens its thread (`apps/web/src/pages/connectChat.test.tsx`)
- attaches a file to a reply and shows the chip on the sent message (`apps/web/src/pages/connectChat.test.tsx`)
- offers the people picker for any registered user when open messaging is on (`apps/web/src/pages/connectChat.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/8056_msg_open/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/messages/messages.controller.ts`
- `apps/api/src/messages/messages.service.ts`
- `apps/api/src/messages/messaging-settings.controller.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/msg.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/time.ts`
- `apps/web/src/mocks/handlers.org.ts`
- `apps/web/src/mocks/orgData.ts`
- `apps/web/src/pages/Connect.tsx`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/settings/MessagingSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/8056_msg_open.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/messages-open.test.ts`
- `apps/api/test/messages.test.ts`
- `apps/web/src/pages/connectChat.test.tsx`
- `tests/db-security/cases/61_msg_open.sql`
Docs:
- `docs/changelog-fragments/2026-12-02-m1-connect-chat.md`
