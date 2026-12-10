# Check new SQL mirrors match migration numbers

Spec note for PR #1975, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Check new SQL mirrors match migration numbers
- Base branch: `main`
- Size: 6 files changed, 75 insertions(+), 2 deletions(-)
- Class: No runtime change beyond strings and docs.
- Migration: none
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
- `tools/install/check-mirror-names.sh`
Tests:
- `apps/api/test/field-trips.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-mirror-name-check.md`
