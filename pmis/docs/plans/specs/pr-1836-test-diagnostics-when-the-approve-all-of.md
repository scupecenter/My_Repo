# Test: diagnostics when the approve-all of a big New sites batch is short (re-land of #541)

Spec note for PR #1836, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Test: diagnostics when the approve-all of a big New sites batch is short (re-land of #541)
- Base branch: `main`
- Size: documents only in this carrier (wave5 restack); the test diagnostics are already on main via the shared `dumpBatchDiagnostics` helper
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
- none added; `apps/api/test/site-batch-async.test.ts` on main already carries the diagnostics
Docs:
- `docs/changelog-fragments/2026-12-02-site-batch-diagnostics.md`
