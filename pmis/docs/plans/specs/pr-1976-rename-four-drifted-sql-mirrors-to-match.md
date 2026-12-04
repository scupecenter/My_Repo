# Rename four drifted SQL mirrors to match migration folders

Spec note for PR #1976, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Rename four drifted SQL mirrors to match migration folders
- Base branch: `main`
- Contract (`contracts/openapi.yaml`): changed
- Strings: not changed

## Files
Database:
- `db/sql/108_f20_dashboard_settings.sql`
- `db/sql/1092_party_type_map_settings.sql`
- `db/sql/1093_scope_flags_settings.sql`
- `db/sql/546_name_ar_backfill.sql`
- `db/sql/561_dashboard_share_links.sql`
- `db/sql/776_prefill_from_last.sql`

## Tests
- none in this PR

## Docs
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-02-mirror-name-drift.md`

## Commits (without merges)
- Revert "migration 1092_party_type_map_settings -> 1240_party_type_map_settings: renumber off the colliding number (main and the larger stack keep 1092); sql and prisma mirror byte-identical; relayed via Main 01:31 EET"
- migration 1092_party_type_map_settings -> 1240_party_type_map_settings: renumber off the colliding number (main and the larger stack keep 1092); sql and prisma mirror byte-identical; relayed via Main 01:31 EET
- fix(mirrors): keep migration 0776 unchanged, mirror follows it; HANDOVER row
- Fold main-side mirror fixes into drift commit: rename 0561/0776 mirrors to match, regenerate content
- Rename four drifted SQL mirrors to match their migration folders
