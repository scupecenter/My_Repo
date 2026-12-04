# UX-4 record layout designer: show-if rule per register column

Spec note for PR #1155, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
- `docs/plans/2026-11-29-field-first.md`

## What the PR changes
- Title: UX-4 record layout designer: show-if rule per register column
- Base branch: `main`
- Migration: 1002_register_show_if 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/registers/register-columns.controller.ts`
- `apps/api/src/registers/register-columns.service.ts`
- `apps/api/src/registers/registers.service.ts`
Web:
- `apps/web/src/api/registerColumns.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/ShowIfEditor.tsx`
- `apps/web/src/components/showIfDrawer.test.tsx`
- `apps/web/src/lib/showIf.test.ts`
- `apps/web/src/lib/showIf.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerColumns.test.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
## Tests
- `apps/api/test/register-columns.test.ts`
- `apps/web/src/components/showIfDrawer.test.tsx`
- `apps/web/src/lib/showIf.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerColumns.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1155.md`
