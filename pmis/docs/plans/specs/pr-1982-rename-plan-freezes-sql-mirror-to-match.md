# Rename plan-freezes SQL mirror to match migration 0621

Spec note for PR #1982, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Rename plan-freezes SQL mirror to match migration 0621
- Base branch: `main`
- Contract (`contracts/openapi.yaml`): changed
- Strings: not changed

## Files
Database:
- `db/sql/621_plan_freezes.sql`

## Tests
- none in this PR

## Docs
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-03-mirror-621-plan-freezes.md`

## Commits (without merges)
- Mirror db/sql/621_plan_freezes.sql := the migration, byte-identical
- Restore the merged migration 0621_plan_freezes to its merged bytes; keep the mirror identical to it
- docs: HANDOVER row and Arabic changelog fragment (#1982)
- Rename plan-freezes mirror 620 -> 621 to match its migration
