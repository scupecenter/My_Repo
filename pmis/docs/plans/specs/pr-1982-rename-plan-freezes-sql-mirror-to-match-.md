# Rename plan-freezes SQL mirror to match migration 0621

Spec note for PR #1982, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rename plan-freezes SQL mirror to match migration 0621
- Base branch: `main`
- Size: 6 files changed, 41 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches contracts, db
- Migration: none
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
- `db/sql/621_plan_freezes.sql`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-12-03-mirror-621-plan-freezes.md`
