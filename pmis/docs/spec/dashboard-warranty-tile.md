# FINAL-D1c: Warranty and DLP tile on the Dashboard hub tiles (web only, no migration)

Row FINAL-D1c of the work order (re-ported from #1262 onto main; GR-4 and the `warranty_dlp` register (migration 1137) are in main).

## What it does
The hub tiles card shows a "Warranty and DLP" tile when the alerts strip has an expiry entry for the `warranty_dlp` register: the number is periods ended plus ending within the lead time, the subline gives both counts and the lead days (Settings > Expiry radar), and the tile opens `/registers/warranty_dlp`. Hover hint EN and AR.

## Rules
- Gated by the data: the alerts strip only lists a register the caller may view and that is in the expiry radar, so a reader without the Warranty register sees no tile.
- The radar entry for `warranty_dlp` (field `end_date`) is already seeded by migration 1137; an admin edits it in Settings. No new migration.

## Rollout
- Applies to: readers who may view the Warranty / DLP register and where the radar lists it.
- Does not apply to: other readers, other tiles. Grants: none.
