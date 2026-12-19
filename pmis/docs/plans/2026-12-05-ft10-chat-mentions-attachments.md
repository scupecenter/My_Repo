# FT-10 — Connect Chat: @mentions + attachments (0.15.4256)

- Date: 2026-12-05. Base: main `2e65a94696`.
- Review: features best-practice review (`features-best-practice-review-2026-12-05.md`, FT-10, P1).
  Chat messages stored only `body` + `author_id`; threads were participant lists. @mentions existed
  on register/task comments (`mention_user_ids`, `common/mentions.ts`) but not inside chat, and a
  chat message could carry no file. Channels and voice/video calls are FT-41 (LATER) and are not
  built here.

## What it does

- @mentions in chat: a message carries `mention_user_ids` (at most 20) on start and reply. `@1234`
  employee-ID tokens in the body plus explicit ids resolve through the comment mention machinery
  (`resolveMentions`) to the thread's participants only — anyone else is dropped silently, and the
  author is never mentioned. The ids are stored on the message row (`messages.mention_user_ids`)
  and each mentioned participant gets a notification with the existing kind `mention` and a link to
  the thread (`/messages/<thread id>`). The web shows `@1234` tokens as chips (the same
  `splitMentions` rendering as comments) and offers the other participant when `@` is typed.
- Attachments in chat: a file uploads first — `POST /messages/attachments` (staged, for the first
  message of a thread not yet started) or `POST /messages/threads/{thread_id}/attachments` — then
  the message links it with `attachment_ids` (at most 10). The bytes go through the object store
  (`StorageService.store.put`, clamd scan before storing) with the magic-bytes sniff (executables,
  scripts, archives, macros and unknown types refused), 25 MB per file. The link happens atomically
  inside `msg_start` / `msg_reply`, so a message never points at a missing file; only the uploader's
  own not-yet-linked files of the thread (or staged files) can be linked. `GET
  /messages/threads/{thread_id}/attachments/{attachment_id}` downloads a linked file for
  participants; a staged (unlinked) file is not downloadable and is visible to nobody. The web
  shows attached files on the message with a download/open button and an attach control on both
  composers. Messages stay append-only.
- Voice notes are NOT built here: open PR #2003 ("MSG-1 GAP-1: voice notes in Connect > Chat",
  stacked on M1 #1916) already covers them — verified open and unmerged at the time of writing; the
  sniff allowlist knows no audio format, so a voice file cannot arrive as a generic attachment
  either.

## Files

- DB: `apps/api/prisma/migrations/4256_chat_mentions_attachments/migration.sql` + byte-identical
  mirror `db/sql/4256_chat_mentions_attachments.sql` (`messages.mention_user_ids`, new table
  `message_attachments` with participant-only RLS, `msg_mentions` / `msg_notify_mentions` /
  `msg_attach_upload` / `msg_attach_link`, the 5-arg `msg_start` and 4-arg `msg_reply` with the old
  signatures kept as wrappers, the grants block). Prisma: `apps/api/prisma/schema.prisma`
  (`Message.mention_user_ids`, `MessageAttachment` model + back-relations).
- API: `apps/api/src/messages/messages.service.ts` (mentions + attachments on `MessageItemDto`,
  `uploadAttachment`, `downloadAttachment`, `StorageService` injection),
  `apps/api/src/messages/messages.controller.ts` (upload staged / upload to thread / download),
  `apps/api/src/documents/storage.service.ts` (`newObjectKey` gains the `chat` prefix).
- Contract: `contracts/openapi.yaml` (changelog 0.15.4256, `MessageItem.mentions` /
  `MessageItem.attachments`, `MessageAttachment` schema, `mention_user_ids` / `attachment_ids` on
  start and reply, the three attachment paths); `apps/web/src/api/schema.d.ts` (regenerated shape,
  edited by hand — no `npm run gen:api` on this VM); `apps/web/src/api/types.ts`
  (`MessageAttachment`).
- Web: `apps/web/src/api/msg.ts` (`useUploadChatAttachment`, `downloadChatAttachment`,
  `mention_user_ids` / `attachment_ids` on `useStartThread` / `useReply`),
  `apps/web/src/pages/Messages.tsx` (mention chips + attachment list on each message, `@`
  suggestion, attach control on the reply box and the new-message dialog),
  `apps/web/src/pages/MessagesChat.test.tsx` (new), `apps/web/src/i18n/en.json` + `ar.json`
  (`messages.mention_hint`, `attach`, `attach_hint`, `attached`, `remove_attachment`, `download`).

## Tests (CI)

- API `apps/api/test/msg-chat-mentions-attachments.test.ts`: @token in the first message mentions
  the other participant and writes the `mention` notification with the thread link; explicit ids in
  a reply do the same; a mention of someone outside the thread (and of the author) is dropped
  silently with no notification; 401 without a session, 422 on a bad mention list; upload → link to
  a reply → download by the other participant (200, `application/pdf`), 404 for a stranger, the
  same file cannot be linked to a second message; staging with no thread links to the first message
  on start; executable → 422, 26 MB → 413, upload from a stranger → 404; the old 2-arg `msg_reply`
  still works (the db-security cases use it).
- Web `apps/web/src/pages/MessagesChat.test.tsx`: a `@1102` token shows as a chip and a linked
  file as a download button; typing `@11` offers the other participant and inserts `@1103 `; picked
  files list and can be removed before sending.

## Not covered

- Voice notes (open PR #2003) and channels / voice-video calls (FT-41, LATER). Staged files that
  are never linked stay in the store with no row visible to anyone; no cleanup job removes them
  yet. No new permission key, role or grant: chat keeps its manager/report (or System Admin) rule,
  and attachments are visible only to the two participants.
