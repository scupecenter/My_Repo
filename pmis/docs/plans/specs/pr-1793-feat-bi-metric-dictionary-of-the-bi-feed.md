# feat(bi): metric dictionary of the BI feed, docs plus read endpoint (m208 i)

Spec note for PR #1793, extracted from the diff against its base branch (`feat/m208-bi-webhook-event`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(bi): metric dictionary of the BI feed, docs plus read endpoint (m208 i)
- Base branch: `feat/m208-bi-webhook-event`
- Size: 8 files changed, 150 insertions(+)
- Class: Behavior-changing: touches apps/api, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET /dictionary (`apps/api/src/bi/bi-feed.controller.ts`)

## Contract paths added
- /bi/dictionary

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- BI metric dictionary (`apps/api/test/bi-metric-dictionary.test.ts`)
- serves every dataset with an empty metric list until the dictionary grows one (`apps/api/test/bi-metric-dictionary.test.ts`)
- marks the dataset that has a __deletes companion (`apps/api/test/bi-metric-dictionary.test.ts`)
- passes the gate like every read (`apps/api/test/bi-metric-dictionary.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/bi/bi-feed.controller.ts`
- `apps/api/src/bi/bi-feed.service.ts`
- `apps/api/src/bi/bi-metric-dictionary.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/bi-metric-dictionary.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-bi-metric-dictionary.md`
- `docs/spec/bi-metric-dictionary.md`
