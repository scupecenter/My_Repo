# G-2: Acceptance Tests & Commissioning register

Status (checked against main 2026-12-09): 35 of 35 points executed, 0 open.

## Done (verified 2026-12-09)

Spec note for PR #967, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: G-2: Acceptance Tests & Commissioning register
- Base branch: `main`
- Migration: 1131_acceptance_tests_register 1421_acceptance_followups 1422_acc_refresh_site 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/acceptance/acceptance-rules.ts`
- `apps/api/src/contractors/contractor-performance.service.ts`
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/registers/registers.service.ts`
Web:
- `apps/web/src/api/acceptance.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/lib/siteDataScreens.ts`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/acceptanceFollowups.test.tsx`
- `apps/web/src/pages/settings/AcceptanceSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
## Tests
- `apps/api/test/acceptance-rules.test.ts`
- `apps/api/test/acceptance-tests.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/pages/acceptanceFollowups.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-acceptance_tests_register.md`
- `docs/changelog-fragments/2026-12-01-acceptance_followups.md`
- `docs/ops/acceptance-tests.md`
- `docs/reference/relations-map.md`
