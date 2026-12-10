# Record the 0.15.9675 bullet for the prefill-from-last feature

Spec note for PR #1976. Remaining scope after the rename work was dropped by ruling: one Version bullet and its docs. No migration changes, no rollback files.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Record the 0.15.9675 bullet for the prefill-from-last feature
- Base branch: `main`
- Size: 4 files changed, docs and contract bullet only
- Class: Docs/contract-metadata only
- Migration: none added, edited or renamed (the bullet cites the existing migration 0776 and main's mirror `db/sql/775_prefill_from_last.sql`)
- Contract (`contracts/openapi.yaml`): one Version bullet added, 0.15.9675
- Strings: unchanged

## What remains
- `contracts/openapi.yaml`: bullet 0.15.9675 (2026-11-28), prefill of a new record from the site's latest record (B3; migration 0776, mirror `db/sql/775_prefill_from_last.sql`).
- `docs/changelog-fragments/2026-12-02-mirror-name-drift.md`: the changelog fragment.
- This note and its plan note.

## History
The branch first carried six mirror renames (107 -> 108_f20, 545 -> 546, 560 -> 561, 775 -> 776, 1092 and 1093 -> *_settings) and the matching bullet edits; they were dropped by ruling because main's mirrors are immutable.

## API routes added or changed
- none

## Tests added
- none
