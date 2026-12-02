# M2 - Connect > Channels

The communication program ("Connect") is a program of modules, each its own draft PR, default OFF behind Settings switches (owner decision 2026-12-02). M2 is group channels inside Connect > Chat, stacked on M1 (migration 2100).

## What it is

Migration `2110_msg_channels`, contract 0.15.2110. A channel is a `message_thread` with `kind = channel`: the same messages, attachments, record links, edit/delete history, read state and comms search as a direct thread (M1), with 3 to `max_members` members instead of 2. While the switch `channels.features` is off (the default), no channel can be created or changed and existing channels stay replyable until archived.

- **Start:** `POST /messages/channels` with at least two other active users; the creator joins automatically and every member gets a `message_received` notification.
- **Membership:** add and remove through the channel header. Who may add is a setting (`member_add`: the creator and `channels.admin` holders, or every member); removal is creator/admin only. A removed or left member loses access at once (`message_participants.left_at`; the single RLS choke point `msg_is_participant` checks it, so every policy of 0011/2100 follows); a re-add restores the history. The creator cannot be removed.
- **Lifecycle:** rename and archive/restore (creator or `channels.admin`, each behind its own setting); an archived channel is read only. Membership changes, renames and archives are audited.
- **Mute:** per member per thread (`message_thread_prefs`, optional until-time); a muted member is skipped by reply notifications.
- **List:** channels appear once in the thread list with a member count and the creator in the "other" slot; archived channels carry a badge.

## Doors and security

New doors `msg_start_channel`, `msg_channel_admin_of`, `msg_channel_add`, `msg_channel_remove`, `msg_leave_thread`, `msg_channel_rename`, `msg_channel_archive`, `msg_set_thread_pref`; setting doors `channels_features`, `channels_open`, `channels_features_state`, `admin_set_channels_features` (System Admin or all-regions `admin.settings`, reason + step-up + If-Match, audited `channels_features_update`; the PUT merges the sent keys). `msg_reply` notifies every non-muted participant and refuses replies in an archived channel. RLS: `message_thread_prefs` is own-rows only; the application role has no direct writes (REVOKE in `app_grants.sql`). EXECUTE on the new doors goes to the application role (owner decision 2026-12-02).

Permission: one new key `channels.admin` (`channels` / administer), seeded to System Admin only, editable per role in Settings > Access (owner decision 2026-12-02). No new role.

## Settings

Settings > Connect > Channels: master switch, member cap (3-500), who may add members, allow rename, allow archive. Off freezes create and every change; existing channels stay replyable until archived.

## Decisions taken in the build (no approval needed)

- Leaving or being removed ends access immediately (the simpler rule; not "read up to left_at").
- Adding a member sends no separate notification kind: the channel appears in their list and the start message notifies; the added member sees the channel on the next list read.
- The thread list shows a channel with its creator in the `other` slot (the slot is required by the contract; a channel has no single counterpart).
- Channel management actions are offered in the UI and refused by the doors with a clear inline error when the caller lacks the right (the database stays the single choke point; there is no parallel client-side permission copy).

## Tests

Web `connectChannels.test.tsx` (8) plus the M1 suites; API `messages-channels.test.ts` (7); db-security case `62_msg_channels.sql` (8 cases). CI is the first run for API and db-security.

## Announcement read analytics (GAP-5, migration 3903, contract 0.15.3903)

Read and answer rates per announcement, read only, from the existing results data (MSG-1 umbrella GAP-5, `docs/plans/2026-12-02-msg1-integrated-communication.md`). A recipient counts as read once any session of theirs was active after the send (`ann_read_count`, from `user_sessions`): the pop-up cannot be dismissed without answering (ADR 0013), so an active recipient was shown it. The results screen shows the read count and the read/answer rates, and a card in Settings > Connect > Announcements lists them per announcement. The same results right as the other counts (`ann_can_read_results`: the sender or a System Admin); anyone else reads 0. No write, no read marker, no new table, role or permission key.
