# M1 - Connect > Chat (open 1:1 messaging)

Owner decision 2026-12-02: the communication program ("Connect") is decided as a program of modules, each its own draft PR, default OFF behind Settings switches. M1 is open 1:1 messaging; D1 (2026-12-02): any registered user can pick any other registered user as recipient.

## What it is

Migration `8056_msg_open`, contract 0.15.8056. The 0011 messages system is extended in place - same tables, same definer doors, same notification pipeline. While the switch `messaging.features` is off (the default), threads behave exactly as migration 0011 left them.

- **Open start (D1):** any active user can start a thread with any other active user. The picker is the shared PeoplePicker (`/users/picker`); Settings chooses what shows next to the name (employee number or email).
- **Attachments:** files ride the encrypted store of 0048 with the same virus-scan quarantine (a file cannot be opened before `clean`; infected is gone). Upload first (pending, uploader-only), the send claims it; a claimed id cannot be claimed again.
- **Record links:** a message can carry chips to a site, a register or a register record. Labels are snapshots taken at send time, not live joins.
- **Edit / delete:** the author edits or deletes inside admin-set windows. The old text is kept in `message_versions`; a delete leaves a tombstone (empty preview, "deleted" in the thread). All audited.
- **Forward:** a message forwards to another person as a new thread naming the first sender.
- **Read state:** per-message `message_reads`; the thread shows "seen" under my newest message.
- **Search:** comms search over my own threads (`GET /messages/search`).
- **Notification:** `message_received` kind on a new thread/reply.

## Doors and security

New doors `msg_can_start`, `msg_attachment_register`, `msg_attachments_claim`, `msg_start`/`msg_reply` (extended), `msg_edit`, `msg_delete`, `msg_forward`, `msg_mark_message_read`, `msg_attachment_open`; setting doors `messaging_features*`, `admin_set_messaging_features` (System Admin or all-regions `admin.settings`, reason + step-up + If-Match, audited). RLS on the four new tables: participants read, uploader reads own pending upload; the application role has no direct writes (REVOKE in `app_grants.sql`). `messages_guarded_write` replaces `messages_append_only` so the doors can tombstone and edit inside their rules; the announcement path keeps its block.

## Settings

Settings > Connect > Messaging: every option of the shape is editable (master switch, read receipts, attachments count/size/types, links on/off and count, edit and delete windows, forwarding, body length, recipient display, retention period). Off hides the whole feature.

## Retention (GAP-7, migration 8065, contract 0.15.9860)

Chat attachments follow message retention. The period is stated and editable in Settings (`retention_days`, default 365). Nothing is deleted automatically: the period is the stated policy, kept for the day a cleanup is decided. (MSG-1 umbrella GAP-7, `docs/plans/2026-12-02-msg1-integrated-communication.md`.)

## Routes and navigation

Connect lives in the top bar (icon with the unread badge, next to the bell). `/connect/chat` and `/connect/chat/:threadId`; the old `/messages*` addresses redirect. Tabs Mail, Meetings, Calls, Attendance join with their modules.

## Decisions taken in the build (no approval needed)

- Tombstones keep the message row with empty body; the old text stays in `messages` (audited record) and `message_versions`.
- A forward is a new 1:1 thread (subject `Fwd: ...`) so the recipient can reply in place.
- Search snippets are plain text (no HTML) to keep the XSS surface at zero.

## Items listed for the owner (not shipped as gates)

- Recipient-picker email display: `/users/picker` exposes the employee number only; showing emails to everyone is an exposure widening, so the default is the employee number (the setting exists, flagged).
- No new permission keys: edit/delete/forward are DB ownership + windows on the existing messages door. Per-profile keys can come later if wanted.
- `msg_*` EXECUTE granted to the application role on the existing messaging door, same shape as 0011.

## Tests

- API: `apps/api/test/messages-open.test.ts` (switch, open start, edit window + versions, tombstone, forward, attachment claim/scan gate, links, search scope, read state); `messages.test.ts` expectations extended with `open`.
- DB security: `tests/db-security/cases/61_msg_open.sql` (participant-only reads on the four new tables, no direct writes, doors refuse strangers).
- Web: `src/pages/connectChat.test.tsx` (extras hidden while off, edit, tombstone, forward, search, attachment chip, open picker); the old messages suites keep passing.

## Rollout

Off by default. Turn on at Settings > Connect > Messaging. Nothing changes while off.
