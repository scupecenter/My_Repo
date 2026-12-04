# Rename four drifted SQL mirrors to match migration folders

Spec note for PR #1976, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rename four drifted SQL mirrors to match migration folders
- Base branch: `main`
- Size: 11 files changed, 65 insertions(+), 4 deletions(-)
- Class: Behavior-changing: touches contracts, db
- Migration: 561_dashboard_share_links.sql, 776_prefill_from_last.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `contracts/openapi.yaml`
- `db/sql/108_f20_dashboard_settings.sql`
- `db/sql/1092_party_type_map_settings.sql`
- `db/sql/1093_scope_flags_settings.sql`
- `db/sql/546_name_ar_backfill.sql`
- `db/sql/561_dashboard_share_links.sql`
- `db/sql/776_prefill_from_last.sql`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-12-02-mirror-name-drift.md`
