# G-8: Training & Competency register

Spec note for PR #969, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: G-8: Training & Competency register
- Base branch: `main`
- Migration: 1133_training_records_register 1147_training_assignment_check 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/reassignment/reassignment.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/lib/siteDataScreens.ts`
- `apps/web/src/pages/Absence.tsx`
## Tests
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/api/test/training-assignment-check.test.ts`
- `apps/api/test/training-records.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-training_records_register.md`
- `docs/ops/training-records.md`
