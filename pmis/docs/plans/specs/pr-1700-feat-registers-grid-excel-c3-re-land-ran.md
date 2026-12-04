# feat(registers): grid Excel c3 (re-land) - range fill-down on register grids

Spec note for PR #1700, extracted from the diff against its base branch (`feat/xl-grid-excel-c1c2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(registers): grid Excel c3 (re-land) - range fill-down on register grids
- Base branch: `feat/xl-grid-excel-c1c2`
- Size: 8 files changed, 144 insertions(+), 18 deletions(-)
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
- en (2): range_fill, range_fill_tip
- ar (2): range_fill, range_fill_tip

## Tests added
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-range-fill.spec.ts`)
- fill down copies the top cell into the editable rows below (`apps/web/e2e/register-grid-range-fill.spec.ts`)
- a read-only user fills nothing (`apps/web/e2e/register-grid-range-fill.spec.ts`)
- register grid fill down (`apps/web/src/pages/registerRangeFill.test.tsx`)
- copies the top cell text into the entry row below it and counts what was saved (`apps/web/src/pages/registerRangeFill.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/e2e/register-grid-range-fill.spec.ts`
- `apps/web/src/pages/registerRangeFill.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-register-range-fill.md`
- `docs/customer/register-range-paste.md`
