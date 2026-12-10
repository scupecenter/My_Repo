# People picker: me first and department groups in the assign lists

Spec note for PR #928, written in the verification pass from the diff against its base branch (feat/ds4-stage2b). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: People picker: me first and department groups in the assign lists
- Base branch: `feat/ds4-stage2b`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/reassignment/reassignment.service.ts`
Web:
- `apps/web/src/api/admin.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/PeoplePicker.test.tsx`
- `apps/web/src/components/PeoplePicker.tsx`
## Tests
- `apps/api/test/absences-reassignment.test.ts`
- `apps/web/src/components/PeoplePicker.test.tsx`
## Docs
