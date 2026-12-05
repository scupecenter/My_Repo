# U-16 Conversation parts (one unread answer; reactions on messages; no merge of the stores)

Source: unification proposal U-16 (unification-opportunities-2026-12-02). The unread answer needs no migration; reactions on messages add migration 3995 (`message_reactions`). No permission key, no role change.

## What stays separate
Messages (chat between two people: `message_threads`, `message_participants`, `messages`), announcements (a broadcast that needs an answer: `announcement_recipients`, `announcement_responses`) and comments (a note on a task or a register record, with `comment_mentions` and `comment_reactions`) are different things with different rules. They are not merged.

## What is shared in this PR (the part that repeats: read state)
- `GET /me/conversations/unread` returns `{messages, announcements, mentions, total}`:
  - `messages`: threads with a message from the other person the caller has not read (the rule of the thread list, `last_read_at`).
  - `announcements`: announcements the caller has not answered (the rule of `GET /me/announcements/pending`).
  - `mentions`: unread in-app notifications of kind `mention` the caller may see (the Inbox visibility and snooze rules).
  Each number is computed by its own store's service (`MessagesService.unreadThreads`, `AnnouncementsService.pendingCount`, `NotificationsService.unreadOfKind`); the new `ConversationsService` only adds them. Reads only the caller's own rows. No new data.
- Web: one line "Unread conversations" (messages, mentions, announcements) at the top of the Inbox and of Messages, shown only when something is unread. Messages and mentions link to their lists; an announcement is answered in its pop-up.
- The existing Messages badge in the sidebar and the Inbox bell keep their own counts and rules. Nothing is removed.

## Mentions and the parser
Mention parsing (`@1234` and user ids) already lives in one place for comments (`common/mentions.ts`, used by task and register comments) and the mention notification already goes through the one notification writer. A mention inside a message is not added: a thread has exactly two people and both are already notified of each message.

## Reactions on messages (migration 3995)
A message can be acknowledged with a thumbs-up, the same light state as a comment reaction (0346), so it follows the same rules: thumbs-up only, not audited, and the bar to react is the bar to read the thread (a participant).
- Table `message_reactions` (`message_id` FK `messages` ON DELETE CASCADE, `user_id` FK `users` ON DELETE CASCADE, `emoji` CHECK `('👍')`, `created_at`; primary key `(message_id, user_id, emoji)`). Row-level security, FORCE: a person sees the reactions of the messages they can read (the policy reads `messages`, which has its own policy).
- Doors `message_react(uuid, text)` and `message_unreact(uuid, text)` (SECURITY DEFINER, owner `pmis_definer`; EXECUTE to `pmis_app`; helper `message_react_check` stays `pmis_definer`-only). Both refuse `not_found` for a message of a thread the caller is not in, and are idempotent. `pmis_app` keeps SELECT only on the table.
- Routes `PUT` and `DELETE /messages/{message_id}/reactions` (body `{emoji}`), and `MessageItem.reactions` (one entry per emoji: count, and whether the caller reacted).
- Data reset: `data_reset_plan()` patched in place (the 1629 pattern, `ui_assets` anchor) so reactions are KEEP with their messages.
- Announcements get no reaction: a recipient already answers with agree or disagree (`announcement_responses`) and has no page to react on.
- Web: the thumbs-up toggle on each message of a thread (`Messages.tsx`), like the comment acknowledgement.

## Tests
Web: `ConversationsStrip.test.tsx`; `messagesAnnouncements.test.tsx` toggles a reaction and reads the mock state back; `localSignIn.test.tsx` hybrid list gets the routes. API: `conversations-unread.test.ts` and the reactions block of `messages.test.ts` (need PostgreSQL, not run locally).
