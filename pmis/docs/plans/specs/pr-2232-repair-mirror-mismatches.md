# PR 2232: Repair the ten db/sql mirrors that differed from their applied migration (REPAIR-MIRROR-1)

Status: built in this draft PR (branch `repair/mirror-mismatches`). CI is the gate; the writer of this note ran nothing locally.
Type: Tests only.

## What it does
- test(api): field trips dots test dates counted from today (same fix as #2693)
- Add the missing db/sql mirror of 0546_name_ar_backfill
- Repair the ten db/sql mirrors that differed from their applied migration (REPAIR-MIRROR-1)

## Where it changes
Web screens and components:
- none

API code:
- none

Migrations:
- `db/sql/100_site360_sections.sql`
- `db/sql/103_site360_rows.sql`
- `db/sql/105_site360_rows_sources.sql`
- `db/sql/183_lessons_learned_register.sql`
- `db/sql/255_web_push.sql`
- `db/sql/345_comment_reactions_resolve.sql`
- and 5 more

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/api/test/field-trips.test.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
