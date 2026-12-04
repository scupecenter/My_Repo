# PR 2225: feat(settings): register required-field policy - Arabic plural forms of the missing-count toast + required swi

Status: built in this draft PR (branch `feat/settings-quiet-hours`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/api/prisma`: 1 file(s)
- `pmis/apps/web/src`: 8 file(s)
- `pmis/contracts/openapi.yaml`: 1 file(s)
- `pmis/db/sql/4073_notification_quiet_hours.sql`: 1 file(s)

Migrations touched: 2.

## Commits
- chore(migrations): drop stray duplicate of 4073_notification_quiet_hours from pmis/prisma/migrations (MIG-LEFT-2225); the real mirrored pair lives at apps/api/prisma/migrations/4073_ and db/sql/4073_
- fix: renumber migration 4071 to 4073 (4071 is used by another head)
- docs(handover): log organization quiet hours (RULE-63)
- fix(settings): restore the 4071 prisma mirror (byte-identical to db/sql) (SET-PROP-11)
- feat(settings): organization quiet hours in the notification policy (SET-PROP-11, migration 4071)
- feat(settings): register required-field policy - Arabic plural forms of the missing-count toast + required switch tests (SET-PROP-12)

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
