# PR 2168: Rename db/sql mirror to 0772_register_link_fills.sql to match its migration (byte-identical)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Type: Docs, CI or tooling only.

## What it does
- Rename db/sql mirror to 0772_register_link_fills.sql to match its migration (byte-identical)

## Where it changes
Web screens and components:
- none

API code:
- none

Migrations:
- `db/sql/0772_register_link_fills.sql`

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `admin.settings`.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- none

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.

## Done (verified 2026-12-09)

- Mirror name matches its migration, byte-identical: PR #2168 merged 2026-12-05; db/sql/0772_register_link_fills.sql matches migration 0772_register_link_fills.
