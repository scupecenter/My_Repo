# L-A6: cross-site graph and impact

Spec note for PR #1228, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-A6: cross-site graph and impact
- Base branch: `main`
- Size: 21 files changed, 1037 insertions(+), 65 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /site-graph/:site_id (`apps/api/src/registers/p4c.controller.ts`)
- GET /task-delay/:task_id (`apps/api/src/registers/p4c.controller.ts`)
- GET /:register_key/:entity_id/impact (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/site-graph/{site_id}
- /registers/task-delay/{task_id}
- /registers/{key}/{entity_id}/impact

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (15): title, error, empty, companies, orders, company, later, step, related, from, to, summary, truncated, cross_site, other_site
- ar (15): title, error, empty, companies, orders, company, later, step, related, from, to, summary, truncated, cross_site, other_site

## Tests added
- walkImpact (L-A6) (`apps/api/test/link-impact.test.ts`)
- follows the records that name this one, by depth, never revisiting the root or a repeat (`apps/api/test/link-impact.test.ts`)
- depth is capped at 3 and the other direction is not mixed in (`apps/api/test/link-impact.test.ts`)
- stops at the node cap and says so (`apps/api/test/link-impact.test.ts`)
- siteSpread (`apps/api/test/link-impact.test.ts`)
- counts nodes per site and flags a spread to another site (`apps/api/test/link-impact.test.ts`)
- successorsOf (L-A6) (`apps/api/test/link-impact.test.ts`)
- lists the later definitions once each, with their distance, and survives a cycle (`apps/api/test/link-impact.test.ts`)
- LinkImpact (L-A6) (`apps/web/src/components/LinkImpact.test.tsx`)
- groups the reached records by step and flags a spread to another site (`apps/web/src/components/LinkImpact.test.tsx`)
- SiteGraph and TaskDelay (L-A6) (`apps/web/src/components/SiteGraphDelay.test.tsx`)
- the graph lists shared companies and orders only after it is opened (`apps/web/src/components/SiteGraphDelay.test.tsx`)
- the delay view lists later tasks and says when nothing depends on the task (`apps/web/src/components/SiteGraphDelay.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/registers/link-impact.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/LinkImpact.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteGraph.tsx`
- `apps/web/src/components/TaskDelay.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Site.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/link-impact.test.ts`
- `apps/web/src/components/LinkImpact.test.tsx`
- `apps/web/src/components/SiteGraphDelay.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-link-impact.md`
- `docs/ops/link-impact.md`
