# Restack of #1641: conflict-free (base build/g-2-acceptance-tests merged in)

Spec note for PR #2463, written in the verification pass from the diff against its base branch (build/g-2-acceptance-tests). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Restack of #1641: conflict-free (base build/g-2-acceptance-tests merged in)
- Base branch: `build/g-2-acceptance-tests`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: no change

## Files
API:
- `apps/api/src/contractors/contractor-performance.service.ts`
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/registers/registers.service.ts`
Web:
- `apps/web/src/components/navItems.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/lib/registerForms.ts`
## Tests
- `apps/api/test/acceptance-tests.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-acceptance-followups.md`
- `docs/reference/relations-map.md`
