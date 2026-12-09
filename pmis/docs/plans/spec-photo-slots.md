# Spec: Decision-32 photo slots

Status (checked against main 2026-12-09): 6 of 7 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Place 4, field visits: no photo slot on the field-trip register yet (migration 0824 seeds only the assignment-letter scanned-document type). Add a photo document type on the field-trip register following the migration 0470 pattern.

Carrier check (2026-12-04, against main and open PR heads): partly carried. The photo-slot table (migration 469) and the D6 missing-photo rule (#522) are merged. Per-photo QC in slots is open in #1928, snag photos on slots in #2106 and #2320. The five places listed here are not individually verified.

## Agreed requirements
Decision 32, approved by the project lead 2026-11-27 10:29.
- Add a photo field in five places that have none today:
  1. Warehouse: material condition at receipt and at returns.
  2. Demolition: before and after.
  3. HOTO handover.
  4. Field visits and daily reports.
  5. HSE safety and incidents.
- Configurable in Settings, per place: photos mandatory or optional, and the minimum number of photos.
- The photos appear automatically in the Gallery (no manual step).
- Everything already stored in the unified documents system is covered by the Gallery automatically: site and phase acceptance, QC notes, advance payment proof, invoices, minutes, site permits, delivery notices.

## Standing rules that apply
- No isolated feature: connect it to search, filters, saved views, audit, permissions, export, the data-reset plan and Settings.
- Anything configurable goes in Settings.
- Every screen follows the UI standards; a real-stack EN and AR walkthrough with screenshots is required for UI work.
- Additive migrations only. Hide, never delete. No new table without an entry in the data-reset plan.
- No new dependencies. No CHANGELOG.md edit and no openapi version-line edit; the changelog entry, contract version and migration number go in the PR body.

## Source
Brief from the project lead relayed 2026-11-27 11:03 (the site time zone); list named as "next PRs" in the gallery web PR body (#364); order to implement all remaining work 2026-11-27 19:06; spec PR requested 2026-11-27 21:36.

## Numbering reserved
Migration: 0470-0489 range (assigned 2026-11-27 19:09). Take the next free number inside it at build time; re-check live before merge.

## Open details to confirm before build
- None for the requirement itself. Per-place field names and where the Settings screen sits are decided at build, following the existing Settings pattern.

## Done (verified 2026-12-09)

- Warehouse, material condition at receipt and at returns: migration 0470_photo_slots (photo types on the receipt and return records, civil included).
- Demolition before and after: migration 0470 (before and after photo types).
- Handover photos: migration 0470 (photo type on the readiness handover register).
- HSE safety and incident photos: migration 0470 (photo type on the HSE permits register).
- Field visits and daily reports, daily reports half: migration 0473_photo_daily_status (photo types for the daily plan and status updates).
- Configurable in Settings per place, mandatory flag and minimum count: Settings > Documents > Document types edits every seeded type (0470, 0473).
- Photos appear in the gallery automatically: kind photo is in the gallery document kinds (migration 0396_media_gallery).
