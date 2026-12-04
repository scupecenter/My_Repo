# PR 2163: Re-land warranty/DLP expiry radar seed (migration 1236, mirror 1235) with test and fragment

Status: built in this draft PR (branch `build/warranty-dlp-radar-reland`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/api/prisma`: 1 file(s)
- `pmis/apps/api/test`: 1 file(s)
- `pmis/contracts/openapi.yaml`: 1 file(s)
- `pmis/db/sql/1235_dash_hub_cards.sql`: 1 file(s)
- `pmis/db/sql/1236_warranty_dlp_radar_seed.sql`: 1 file(s)

Migrations touched: 3.

## Commits
- fix: pair the dash_hub_cards mirror with its migration number
- Rename db/sql mirror to 1236 to match its migration number (bytes identical)
- Re-land warranty/DLP expiry radar seed (migration 1236, mirror 1235) with test and fragment

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
