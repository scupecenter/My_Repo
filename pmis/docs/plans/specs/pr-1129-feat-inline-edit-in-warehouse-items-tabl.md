# feat: inline edit in warehouse items table (E5 part 1)

Spec note for PR #1129, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: inline edit in warehouse items table (E5 part 1)
- Base branch: `main`
- Size: 10 files changed, 168 insertions(+), 1 deletion(-)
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
- en (2): hint, value
- ar (2): hint, value

## Tests added
- Warehouse items inline edit (E5) (`apps/web/src/pages/warehouseInline.test.tsx`)
- edits the category in place with a reason, and asks for the reason first (`apps/web/src/pages/warehouseInline.test.tsx`)
- cancels with Escape and saves nothing (`apps/web/src/pages/warehouseInline.test.tsx`)

## Files
Code:
- `CHANGELOG.md`
- `HANDOVER.md`
- `apps/web/src/components/InlineReasonCell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Warehouse.tsx`
Tests:
- `apps/web/src/pages/warehouseInline.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-e5-inline-warehouse.md`
- `docs/customer/warehouse.md`
