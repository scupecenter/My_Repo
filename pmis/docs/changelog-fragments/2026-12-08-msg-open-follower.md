## 2026-12-08: Open messaging follows the base (#1920/#2230) instead of a second copy
**Changed**
- Migration 8056 is now a follower of 2100/2110: it creates no messaging table and repeats no switch function. It only adds the actor checks on the two flag readers, the cap on unsent uploads (25 MB, 20 files), the view check on a linked record, the purge of stale unsent uploads, and the two union send doors (mentions, attachments and links) over the base doors, with the channel rules.
- Migration 4256 (@mentions and file uploads) uses the base message_attachments table (`uploaded_by`, `thread_id`) and does not create it.
- No new table, permission key or grant.
