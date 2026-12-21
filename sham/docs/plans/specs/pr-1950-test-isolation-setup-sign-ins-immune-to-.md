# test isolation: setup sign-ins immune to the new-device switch

Spec note for PR #1950, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: test isolation: setup sign-ins immune to the new-device switch
- Base branch: `main`
- Size: 6 files changed, 73 insertions(+), 1 deletion(-)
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
Tests:
- `apps/api/test/helpers.ts`
- `apps/api/test/new-device.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-new-device-test-isolation.md`
