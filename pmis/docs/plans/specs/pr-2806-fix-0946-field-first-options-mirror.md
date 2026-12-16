# PR 2806: Mirror prisma 0946_field_first_options in db/sql (0946, N==N)

Status: docs only after wave5 audit (2026-12-16): the mirror already exists on main as db/sql/946_field_first_options.sql, byte-identical to prisma 0946; the duplicate db/sql/0946 file was dropped at restack. Original status: built in this draft PR (branch `fix/0946-field-first-options-mirror`). CI is the gate; the writer of this note ran nothing locally.
Type: Docs, CI or tooling only.

## What it does
- Mirror prisma 0946_field_first_options in db/sql (0946, N==N)

## Where it changes
Web screens and components:
- none

API code:
- none

Migrations:
- none (duplicate of main `db/sql/946_field_first_options.sql`, dropped)

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `app.region_ids`.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- none

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
