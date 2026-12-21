# docs+test(warranty_dlp): auto-snag rule payload for rejected claims

Spec note for PR #1660, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: docs+test(warranty_dlp): auto-snag rule payload for rejected claims
- Base branch: `main`
- Size: 2 files changed, 47 insertions(+)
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
- warranty_dlp preset: result_failed with auto_snag on a rejected claim (`apps/api/test/alert-rules.test.ts`)
- the documented payload passes the params check, is off until saved, and raises one snag per rejected claim (`apps/api/test/alert-rules.test.ts`)

## Files
Code:
- none
Tests:
- `apps/api/test/alert-rules.test.ts`
Docs:
- `docs/ops/warranty-dlp.md`
