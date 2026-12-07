# FT-10 - Connect Chat: @mentions (0.15.4256, migration 8082)

Stacked on the M1 messaging migration (8080, which also owns message_attachments, with thread_id).

## What it does

- A message carries `mention_user_ids` (at most 20) on start and reply. `@1234` employee-ID tokens in the body plus explicit ids resolve through the comment mention machinery (`resolveMentions`) to the thread's participants only. Anyone else is dropped silently and the author is never mentioned. The ids are stored on the message row (`messages.mention_user_ids`) and each mentioned participant gets a notification of the existing kind `mention`, with a link to the thread.
- The API writes the mentions with one extra door, `msg_mentions_apply(message, mentions)`, right after `msg_start` / `msg_reply` in the same transaction (author only, once, within a minute of sending). `msg_start` and `msg_reply` are not redefined here, so the channel logic that migration 8081 puts in `msg_reply` is not overwritten.
- The web shows `@1234` tokens as chips (the same `splitMentions` rendering as comments) and offers the other participant when `@` is typed.

## Attachments

Not part of this change. Chat attachments (upload, link, download, the `message_attachments` table) are the M1 ones of 0.15.2100. This change used to carry its own table and endpoints; those are dropped in favour of the M1 shape, which now also has `thread_id`.

## Files

- DB: `apps/api/prisma/migrations/8082_chat_mentions/migration.sql` and the byte-identical mirror `db/sql/8082_chat_mentions.sql`.
- API: `messages.service.ts` (`mentions` on each message, `mention_user_ids` on start and reply), `prisma/schema.prisma` (`Message.mention_user_ids`).
- Web: `pages/Messages.tsx`, i18n `messages.mention_hint`.
- Tests: `test/msg-chat-mentions.test.ts`, `pages/chatMentions.test.tsx`.
