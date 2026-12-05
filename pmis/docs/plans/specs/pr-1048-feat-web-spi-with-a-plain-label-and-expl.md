# feat(web): SPI with a plain label and explanation (DB B, part 1)

Spec note for PR #1048, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): SPI with a plain label and explanation (DB B, part 1)
- Base branch: `main`
- Size: 11 files changed, 161 insertions(+), 14 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (7): na, name, ahead, on, behind, explain, unavailable
- ar (7): na, name, ahead, on, behind, explain, unavailable

## Tests added
- index reading (`apps/web/src/lib/indexReading.test.ts`)
- bands the value (`apps/web/src/lib/indexReading.test.ts`)
- uses the typed wording first, then the translation (`apps/web/src/lib/indexReading.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/indexReading.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardIndexReading.tsx`
- `apps/web/src/pages/dashboardScurve.tsx`
Tests:
- `apps/web/src/lib/indexReading.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-dashboard-index-reading.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-index-reading.md`
