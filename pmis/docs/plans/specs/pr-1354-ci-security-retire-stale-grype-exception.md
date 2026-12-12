# ci(security): retire stale grype exceptions, add dependency floor check

Spec note for PR #1354, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ci(security): retire stale grype exceptions, add dependency floor check
- Base branch: `main`
- Size: 3 files changed, 71 insertions(+)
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
- `tools/check-security-dependency-floors.cjs`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-11-30-retire-grype-exceptions.md`
- `docs/spec/dependency-security-review-2026-11-30.md`
