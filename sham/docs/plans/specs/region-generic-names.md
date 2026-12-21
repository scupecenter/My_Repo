# Generic region names (RN-1)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## What already exists
`regions` (ids 1 to 7, seeded with names by migration 0013) and `region_aliases` (0059), the one table imports and site creation resolve a region through, edited in Settings > Template mapping with a reason and an audit row.

## The gap
The public repo and the screens carried the real region names as product data.

## What this adds
- Migration 0948: renames seeded names to generic ones (only rows still holding the seeded name) and adds the new names as aliases. Idempotent, additive.
- The Profile page reads region names from `GET /regions` instead of a built-in list.
- Test fixtures use the generic names.

## Choices
- Ids and codes stay: they are keys.
- Old names stay as aliases already stored; the owner edits aliases in Settings.
- Staff registry and fleet home-region values are unchanged.

## Done (verified 2026-12-09)

migration 0948_region_generic_names; region_aliases (0059); Profile.tsx reads regions via the regions query (no built-in list)
