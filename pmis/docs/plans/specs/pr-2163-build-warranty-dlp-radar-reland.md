# PR 2163: Re-land warranty/DLP expiry radar seed (migration 1236, mirror 1235) with test and fragment

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Type: Tests only.

## What it does
- fix: pair the dash_hub_cards mirror with its migration number
- Rename db/sql mirror to 1236 to match its migration number (bytes identical)
- Re-land warranty/DLP expiry radar seed (migration 1236, mirror 1235) with test and fragment

## Where it changes
Web screens and components:
- none

API code:
- none

Migrations:
- `apps/api/prisma/migrations/1236_warranty_dlp_radar_seed/migration.sql`
- `db/sql/1235_dash_hub_cards.sql`
- `db/sql/1235_warranty_dlp_radar_seed.sql`
- `db/sql/1236_warranty_dlp_radar_seed.sql`

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `expiry.radar`.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/api/test/warranty-dlp-radar-seed.test.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.

## Done (verified 2026-12-09)

- 1236_warranty_dlp_radar_seed + mirror db/sql/1236
- the dash_hub_cards mirror pairing fix (db/sql/1235 pair)
- warranty-dlp-radar-seed.test.ts
