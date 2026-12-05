# feat(web): record form pickers for site, document and warehouse_item columns

Spec note for PR #2631, written in the verification pass from the diff against its base branch (feat/record-form-type-editors). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): record form pickers for site, document and warehouse_item columns
- Base branch: `feat/record-form-type-editors`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/components/RegisterFieldsTypes.test.tsx`
## Tests
- `apps/web/src/components/RegisterFieldsTypes.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-record-form-ref-pickers.md`
