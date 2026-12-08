# chore(db): repair four migration mirrors (0561, 0776, 1092, 1093)

Spec note for PR #1906, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: chore(db): repair four migration mirrors (0561, 0776, 1092, 1093)
- Base branch: `main`
- Size: 7 files changed, 22 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches db
- Migration: 561_dashboard_share_links.sql, 776_prefill_from_last.sql
- Contract (`contracts/openapi.yaml`): unchanged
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
- `db/sql/1092_party_type_map_settings.sql`
- `db/sql/1093_scope_flags_settings.sql`
- `db/sql/561_dashboard_share_links.sql`
- `db/sql/776_prefill_from_last.sql`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-12-02-migration-mirrors-repair.md`
- `docs/customer/README.md`
