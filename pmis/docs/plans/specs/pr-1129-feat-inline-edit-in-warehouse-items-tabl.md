# feat: inline edit in warehouse items table (E5 part 1)

Spec note for PR #1129, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: inline edit in warehouse items table (E5 part 1)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/InlineReasonCell.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/warehouseInline.test.tsx`
## Tests
- `apps/web/src/pages/warehouseInline.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-e5-inline-warehouse.md`
- `docs/customer/warehouse.md`
