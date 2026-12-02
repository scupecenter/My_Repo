# U-16 Conversation parts (one unread answer; no merge of the stores)

Source: unification proposal U-16 (unification-opportunities-2026-12-02). Approved to build by the owner through the main agent, 2026-12-03. No migration, no table, no key, no permission, no grant.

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

## Held for a decision (needs a new table)
Reactions on messages and announcements. Reactions today exist only for comments (`comment_reactions`, 0346, FK to `comments`). Sharing one reaction service across the three stores needs one polymorphic table (proposal: `conversation_reactions(entity_kind, entity_id, user_id, emoji)`, own-row insert and delete through functions, select by RLS on the entity's reader). That is a new table with RLS and a grant, so it is not built here; the proposal goes to the owner.

## Tests
Web: `ConversationsStrip.test.tsx`; `localSignIn.test.tsx` hybrid list gets the route. API: `conversations-unread.test.ts` (needs PostgreSQL, not run locally).
