# test(links): leak tests for the links program (L-A8)

Spec note for PR #1246, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: test(links): leak tests for the links program (L-A8)
- Base branch: `main`
- Size: 49 files changed, 1810 insertions(+), 116 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /site-graph/:site_id (`apps/api/src/registers/p4c.controller.ts`)
- GET /task-delay/:task_id (`apps/api/src/registers/p4c.controller.ts`)
- GET /:register_key/:entity_id/impact (`apps/api/src/registers/p4c.controller.ts`)
- POST /:register_key/link-counts (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/site-graph/{site_id}
- /registers/task-delay/{task_id}
- /registers/{key}/{entity_id}/impact
- /registers/{key}/link-counts

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (29): title, error, empty, companies, orders, company, later, step, related, from, to, summary, truncated, cross_site, other_site, direct, scope, comments, link_counts_col, link_counts_hint, bulk_link, bulk_link_title, bulk_link_hint, bulk_link_field, bulk_link_sites
- ar (29): title, error, empty, companies, orders, company, later, step, related, from, to, summary, truncated, cross_site, other_site, direct, scope, comments, link_counts_col, link_counts_hint, bulk_link, bulk_link_title, bulk_link_hint, bulk_link_field, bulk_link_sites

## Tests added
- entity related: one group in full (L-A2) (`apps/api/test/entity-related-rules.test.ts`)
- lists up to the given cap instead of the first MAX_ITEMS (`apps/api/test/entity-related-rules.test.ts`)
- entity related: kinds (L-A2) (`apps/api/test/entity-related-rules.test.ts`)
- meeting is a kind of its own (`apps/api/test/entity-related-rules.test.ts`)
- L-A7: a register offers has / has no link fields and roll-up counts from the declared links, and the list accepts them (`apps/api/test/f3-view-filters.test.ts`)
- walkImpact (L-A6) (`apps/api/test/link-impact.test.ts`)
- follows the records that name this one, by depth, never revisiting the root or a repeat (`apps/api/test/link-impact.test.ts`)
- depth is capped at 3 and the other direction is not mixed in (`apps/api/test/link-impact.test.ts`)
- stops at the node cap and says so (`apps/api/test/link-impact.test.ts`)
- siteSpread (`apps/api/test/link-impact.test.ts`)
- counts nodes per site and flags a spread to another site (`apps/api/test/link-impact.test.ts`)
- successorsOf (L-A6) (`apps/api/test/link-impact.test.ts`)
- lists the later definitions once each, with their distance, and survives a cycle (`apps/api/test/link-impact.test.ts`)
- related panel and impact (L-A2, L-A6) (`apps/api/test/links-leak.test.ts`)
- a site, task or meeting outside the caller regions or modules is not shown, and no group is sent (`apps/api/test/links-leak.test.ts`)
- the impact of a register record is refused without the register view (`apps/api/test/links-leak.test.ts`)
- site graph and task delay (L-A6) (`apps/api/test/links-leak.test.ts`)
- a site or task of another region is not shown, and a caller with no Site Register right gets nothing (`apps/api/test/links-leak.test.ts`)
- the same calls work for a caller who may read the site (the block is the rights, not the route) (`apps/api/test/links-leak.test.ts`)
- search (L-A3) (`apps/api/test/links-leak.test.ts`)
- comments of a task in another region and an exact Site ID of another region are not found (`apps/api/test/links-leak.test.ts`)
- a caller with the right sees both (`apps/api/test/links-leak.test.ts`)
- a register scope is validated and a scope on a register the caller cannot read finds nothing (`apps/api/test/links-leak.test.ts`)
- link counts and link filters (L-A7) (`apps/api/test/links-leak.test.ts`)
- the roll-up counts are refused without the register view (`apps/api/test/links-leak.test.ts`)
- the link filter fields are not offered, and the list is refused, without the register view (`apps/api/test/links-leak.test.ts`)
- parseSearchScope (L-A3) (`apps/web/src/api/searchScope.test.ts`)
- a group name before a colon limits the search to that group (`apps/web/src/api/searchScope.test.ts`)
- in:<register> limits the register groups to one register (`apps/web/src/api/searchScope.test.ts`)
- an unknown prefix, or in: without a text, is just text (`apps/web/src/api/searchScope.test.ts`)
- commonSiteId (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- is the shared site, or null when the sites differ or are missing (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- BulkLinkDialog (L-A5) (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- applies the chosen link field and record to the selection (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- warns when a one-site link is used on records of different sites (`apps/web/src/components/BulkLinkDialog.test.tsx`)
- CommandPalette direct open (L-A3) (`apps/web/src/components/CommandPaletteDirect.test.tsx`)
- lists the exact record first and Enter opens it (`apps/web/src/components/CommandPaletteDirect.test.tsx`)
- EntityRelated show all (L-A2) (`apps/web/src/components/EntityRelated.test.tsx`)
- shows a Show all button only on a group with more rows than listed (`apps/web/src/components/EntityRelated.test.tsx`)
- LinkImpact (L-A6) (`apps/web/src/components/LinkImpact.test.tsx`)
- and 4 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/registers/link-impact.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/api/src/relations/entity-related.controller.ts`
- `apps/api/src/relations/entity-related.rules.ts`
- `apps/api/src/relations/entity-related.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/web/src/api/entityRelated.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/search.ts`
- `apps/web/src/components/BulkLinkDialog.tsx`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/EntityRelated.tsx`
- `apps/web/src/components/LinkImpact.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteGraph.tsx`
- `apps/web/src/components/TaskDelay.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Site.tsx`
- `contracts/openapi.yaml`
Tests:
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
Docs:
- `docs/changelog-fragments/2026-11-30-bulk-linking.md`
- `docs/changelog-fragments/2026-11-30-entity-links-show-all.md`
- `docs/changelog-fragments/2026-11-30-link-filters.md`
- `docs/changelog-fragments/2026-11-30-link-impact.md`
- `docs/changelog-fragments/2026-11-30-links-leak-tests.md`
- `docs/changelog-fragments/2026-11-30-search-scope.md`
- `docs/ops/bulk-linking.md`
- `docs/ops/entity-links-show-all.md`
- `docs/ops/link-filters.md`
- `docs/ops/link-impact.md`
- `docs/ops/link-leak-tests.md`
- `docs/ops/search-scope.md`
