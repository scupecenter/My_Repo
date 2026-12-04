# test(links): leak tests for the links program (L-A8)

Spec note for PR #1246, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: test(links): leak tests for the links program (L-A8)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/registers/link-impact.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/api/src/relations/entity-related.controller.ts`
- `apps/api/src/relations/entity-related.rules.ts`
- `apps/api/src/relations/entity-related.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
Web:
- `apps/web/src/api/entityRelated.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/search.ts`
- `apps/web/src/api/searchScope.test.ts`
- `apps/web/src/components/BulkLinkDialog.test.tsx`
- `apps/web/src/components/BulkLinkDialog.tsx`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/CommandPaletteDirect.test.tsx`
- `apps/web/src/components/EntityRelated.test.tsx`
- `apps/web/src/components/EntityRelated.tsx`
- `apps/web/src/components/LinkImpact.test.tsx`
- `apps/web/src/components/LinkImpact.tsx`
## Tests
- `apps/api/test/entity-related-rules.test.ts`
- `apps/api/test/f3-view-filters.test.ts`
- `apps/api/test/link-impact.test.ts`
- `apps/api/test/links-leak.test.ts`
- `apps/web/src/api/searchScope.test.ts`
- `apps/web/src/components/BulkLinkDialog.test.tsx`
- `apps/web/src/components/CommandPaletteDirect.test.tsx`
- `apps/web/src/components/EntityRelated.test.tsx`
- `apps/web/src/components/LinkImpact.test.tsx`
- `apps/web/src/components/SiteGraphDelay.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-bulk-linking.md`
- `docs/changelog-fragments/2026-11-30-entity-links-show-all.md`
- `docs/changelog-fragments/2026-11-30-link-filters.md`
- `docs/changelog-fragments/2026-11-30-link-impact.md`
- `docs/changelog-fragments/2026-11-30-links-leak-tests.md`
- `docs/changelog-fragments/2026-11-30-search-scope.md`
- `docs/ops/bulk-linking.md`
- `docs/ops/entity-links-show-all.md`
