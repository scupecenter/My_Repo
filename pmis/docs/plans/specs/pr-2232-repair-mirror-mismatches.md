# PR 2232: Repair the ten db/sql mirrors that differed from their applied migration (REPAIR-MIRROR-1)

Status: built in this draft PR (branch `repair/mirror-mismatches`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/api/test`: 1 file(s)
- `pmis/db/sql/100_site360_sections.sql`: 1 file(s)
- `pmis/db/sql/103_site360_rows.sql`: 1 file(s)
- `pmis/db/sql/105_site360_rows_sources.sql`: 1 file(s)
- `pmis/db/sql/183_lessons_learned_register.sql`: 1 file(s)
- `pmis/db/sql/255_web_push.sql`: 1 file(s)
- `pmis/db/sql/345_comment_reactions_resolve.sql`: 1 file(s)
- `pmis/db/sql/346_user_contrast.sql`: 1 file(s)
- `pmis/db/sql/545_name_ar_backfill.sql`: 1 file(s)
- `pmis/db/sql/560_dashboard_share_links.sql`: 1 file(s)
- `pmis/db/sql/658_scheduled_export_mail.sql`: 1 file(s)
- `pmis/db/sql/775_prefill_from_last.sql`: 1 file(s)

Migrations touched: 11.

## Commits
- test(api): field trips dots test dates counted from today (same fix as #2693)
- Add the missing db/sql mirror of 0546_name_ar_backfill
- Repair the ten db/sql mirrors that differed from their applied migration (REPAIR-MIRROR-1)

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
