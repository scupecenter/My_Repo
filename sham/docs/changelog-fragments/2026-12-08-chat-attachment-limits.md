## 2026-12-08: Chat attachment limits follow the messaging settings

**Changed**
- Uploading a file inside a chat (`POST /messages/threads/:id/attachments`) follows the file size and type list in the messaging settings when they are on, with the 25 MB ceiling as is; while off, the previous behaviour remains.
- An attachment-limits line (file count and size) beside the attach button in chat, with interface and server tests and an @ mentions test.
