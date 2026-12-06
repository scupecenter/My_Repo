# PR 2166: Rename the 0629_link_triggers mirror to match the migration directory

Status: built in this draft PR (branch `fix629mirror`). CI is the gate; the writer of this note ran nothing locally.
Type: Tests only.

## What it does
- Mirror db/sql/0629_link_triggers.sql := the migration, byte-identical
- Restore the merged migration 0629_link_triggers to its merged bytes; keep the mirror identical to it
- test(api): field trips dots test dates counted from today (same fix as #2693)
- Rename the 0629_link_triggers mirror to match the migration directory

## Where it changes
Web screens and components:
- none

API code:
- none

Migrations:
- `apps/api/prisma/migrations/0629_link_triggers/migration.sql`
- `db/sql/0629_link_triggers.sql`

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `admin.settings`.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/api/test/field-trips.test.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
