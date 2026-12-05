# GR-5: Site Material Reconciliation & Delivery register

Spec note for PR #980, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: GR-5: Site Material Reconciliation & Delivery register
- Base branch: `main`
- Migration: 4531_material_reconciliation_register 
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
- `apps/api/test/material-reconciliation.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-material_reconciliation_register.md`
- `docs/ops/material-reconciliation.md`
