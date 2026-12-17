# feat(web): record form editors for the register-columns types (contract 0.15.5078)

Spec note for PR #2626, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): record form editors for the register-columns types (contract 0.15.5078)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: no change

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/fieldTypeLibrary.tsx` (FieldInput lives there on main)
- `apps/web/src/components/RegisterFieldsTypes.test.tsx`
## Tests
- `apps/web/src/components/RegisterFieldsTypes.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-record-form-type-editors.md`
