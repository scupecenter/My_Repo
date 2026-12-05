# G-9: Stakeholder Directory register

Spec note for PR #970, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: G-9: Stakeholder Directory register
- Base branch: `main`
- Migration: 1134_stakeholder_directory_register 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/permissions/catalogue.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/lib/siteDataScreens.ts`
## Tests
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/api/test/stakeholder-directory.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-stakeholder_directory_register.md`
- `docs/ops/stakeholder-directory.md`
