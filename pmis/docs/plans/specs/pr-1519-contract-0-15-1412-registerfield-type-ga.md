# Contract 0.15.1412: RegisterField.type gains computed

Spec note for PR #1519, extracted from the diff against its base branch (`feat/calc-columns-e4`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Contract 0.15.1412: RegisterField.type gains computed
- Base branch: `feat/calc-columns-e4`
- Size: 7 files changed, 116 insertions(+), 73 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- FieldInput computed type (`apps/web/src/components/RegisterFieldComputed.test.tsx`)
- renders the derived value as read-only text, with no input control (`apps/web/src/components/RegisterFieldComputed.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/mocks/registersData.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/web/src/components/RegisterFieldComputed.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-register-field-computed-type.md`
