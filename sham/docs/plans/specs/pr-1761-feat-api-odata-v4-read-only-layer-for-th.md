# feat(api): OData v4 read-only layer for the BI feed (m208 step 4)

Spec note for PR #1761, extracted from the diff against its base branch (`feat/pkgA-m208-bi-feed-core`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(api): OData v4 read-only layer for the BI feed (m208 step 4)
- Base branch: `feat/pkgA-m208-bi-feed-core`
- Size: 11 files changed, 909 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET / (`apps/api/src/bi/bi-odata.controller.ts`)
- GET /:set (`apps/api/src/bi/bi-odata.controller.ts`)
- GET /:set/$count (`apps/api/src/bi/bi-odata.controller.ts`)

## Contract paths added
- /bi/odata
- /bi/odata/$metadata
- /bi/odata/{set}
- /bi/odata/{set}/$count

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- BI OData service document and metadata (`apps/api/test/bi-odata-service.test.ts`)
- lists the entity sets under sanitised names (`apps/api/test/bi-odata-service.test.ts`)
- writes $metadata with sanitised type, set and property names and the row_id key (`apps/api/test/bi-odata-service.test.ts`)
- BI OData entity set (`apps/api/test/bi-odata-service.test.ts`)
- adds row_id as the 1-based position and returns context, count and page (`apps/api/test/bi-odata-service.test.ts`)
- pages at the row cap and carries the query into the nextLink (`apps/api/test/bi-odata-service.test.ts`)
- shrinks a client $top across pages instead of losing it (`apps/api/test/bi-odata-service.test.ts`)
- a $top the page already covers gets no nextLink (`apps/api/test/bi-odata-service.test.ts`)
- filters and selects on the sanitised names (`apps/api/test/bi-odata-service.test.ts`)
- audits once per read (`apps/api/test/bi-odata-service.test.ts`)
- refuses bad input instead of ignoring it (`apps/api/test/bi-odata-service.test.ts`)
- answers 404 for an unknown set (`apps/api/test/bi-odata-service.test.ts`)
- BI OData $count segment (`apps/api/test/bi-odata-service.test.ts`)
- counts after $filter (`apps/api/test/bi-odata-service.test.ts`)
- applies no other query option (`apps/api/test/bi-odata-service.test.ts`)
- reports:bi_read token scope on the OData routes (`apps/api/test/bi-odata-service.test.ts`)
- reaches GET /bi/odata and everything under it, nothing else (`apps/api/test/bi-odata-service.test.ts`)
- BI feed OData query options (`apps/api/test/bi-odata.test.ts`)
- filters (`apps/api/test/bi-odata.test.ts`)
- orders, skips, tops, selects and counts (`apps/api/test/bi-odata.test.ts`)
- filters on Edm.Date literals, comparing the date part of datetime values (`apps/api/test/bi-odata.test.ts`)
- refuses what it does not support instead of ignoring it (`apps/api/test/bi-odata.test.ts`)
- writes metadata with a key and typed properties (`apps/api/test/bi-odata.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/bi/bi-odata.controller.ts`
- `apps/api/src/bi/bi-odata.service.ts`
- `apps/api/src/bi/bi.providers.ts`
- `apps/api/src/bi/odata.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/bi-odata-service.test.ts`
- `apps/api/test/bi-odata.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-bi-odata.md`
