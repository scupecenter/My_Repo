# K5 (m159): tests for the adjustment cap options (5, 10, 20, no limit)

Spec note for PR #1421, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: K5 (m159): tests for the adjustment cap options (5, 10, 20, no limit)
- Base branch: `main`
- Size: 3 files changed, 31 insertions(+)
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
- with the cap set to no limit (100) the largest adjustment (50, the table limit) is accepted, and 5 refuses what 10 would allow (`apps/api/test/company-score.test.ts`)
- the cap of the manual adjustment offers 5, 10, 20 and no limit (`apps/web/src/pages/companyScore.test.tsx`)

## Files
Code:
- none
Tests:
- `apps/api/test/company-score.test.ts`
- `apps/web/src/pages/companyScore.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-company-score-cap-tests.md`
