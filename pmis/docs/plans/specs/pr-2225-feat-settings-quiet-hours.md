# PR 2225: feat(settings): register required-field policy - Arabic plural forms of the missing-count toast + required swi

Status: built in this draft PR (branch `feat/settings-quiet-hours`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- chore(migrations): drop stray duplicate of 4073_notification_quiet_hours from pmis/prisma/migrations (MIG-LEFT-2225); the real mirrored pair lives at apps/api/prisma/migrations/4073_ and db/sql/4073_
- fix: renumber migration 4071 to 4073 (4071 is used by another head)
- docs(handover): log organization quiet hours (RULE-63)
- fix(settings): restore the 4071 prisma mirror (byte-identical to db/sql) (SET-PROP-11)
- feat(settings): organization quiet hours in the notification policy (SET-PROP-11, migration 4071)
- feat(settings): register required-field policy - Arabic plural forms of the missing-count toast + required switch tests (SET-PROP-12)

## Where it changes
Web screens and components:
- `apps/web/src/pages/settings/Notifications.tsx`

API code:
- none

Migrations:
- `apps/api/prisma/migrations/4071_notification_quiet_hours/migration.sql`
- `apps/api/prisma/migrations/4073_notification_quiet_hours/migration.sql`
- `db/sql/4071_notification_quiet_hours.sql`
- `db/sql/4073_notification_quiet_hours.sql`
- `prisma/migrations/4071_notification_quiet_hours/migration.sql`

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `admin.settings`, `notifications.policy`, `np.quiet`, `np.quiet_from`, `np.quiet_note`, `np.quiet_on`, `np.quiet_to`.

## Language
New EN keys: 5. New AR keys: 9. EN and AR counts differ, check before merge.

## Tests
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/registerColumns.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
