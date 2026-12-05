# GR-6: Fleet Compliance & Trips register

Spec note for PR #974, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: GR-6: Fleet Compliance & Trips register
- Base branch: `main`
- Migration: 1138_fleet_compliance_register 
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
- `apps/api/test/fleet-compliance.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-fleet_compliance_register.md`
- `docs/changelog-fragments/2026-12-04-f31-974-dup-pm.md`
- `docs/ops/fleet-compliance.md`
