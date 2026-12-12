# feat(bi): changed-since watermark and no-table deletions story (m208 f)

Spec note for PR #1790, extracted from the diff against its base branch (`feat/pkgA-m208-bi-odata`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(bi): changed-since watermark and no-table deletions story (m208 f)
- Base branch: `feat/pkgA-m208-bi-odata`
- Size: 10 files changed, 129 insertions(+), 22 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- BI feed changed-since watermark (`apps/api/test/bi-feed-sync.test.ts`)
- passes since through and answers the watermark (`apps/api/test/bi-feed-sync.test.ts`)
- refuses a malformed since (`apps/api/test/bi-feed-sync.test.ts`)
- still reads the full dataset with no since (`apps/api/test/bi-feed-sync.test.ts`)
- carries the since watermark through and answers it back (`apps/api/test/bi-odata-service.test.ts`)
- keeps since across the nextLink and refuses a bad one (`apps/api/test/bi-odata-service.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/bi/bi-dataset-source.ts`
- `apps/api/src/bi/bi-feed.service.ts`
- `apps/api/src/bi/bi-odata.service.ts`
- `apps/api/src/bi/odata.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/bi-feed-sync.test.ts`
- `apps/api/test/bi-odata-service.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-bi-feed-since.md`
- `docs/spec/bi-feed-sync.md`
