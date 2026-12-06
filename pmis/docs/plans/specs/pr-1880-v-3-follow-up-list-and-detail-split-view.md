# V-3 follow-up: list and detail split view on My Work (tasks)

Spec note for PR #1880, extracted from the diff against its base branch (`feat/list-detail`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: V-3 follow-up: list and detail split view on My Work (tasks)
- Base branch: `feat/list-detail`
- Size: 16 files changed, 171 insertions(+), 52 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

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
- MyWorkListDetail (V-3 tasks) (`apps/web/src/components/MyWorkListDetail.test.tsx`)
- lists the buckets flat, opens the chosen task pane and the drawer (`apps/web/src/components/MyWorkListDetail.test.tsx`)
- the SLA pick narrows the rows like the list view (`apps/web/src/components/MyWorkListDetail.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/ListDetail.tsx`
- `apps/web/src/components/MyWorkListDetail.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/MyWork.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/MyWorkListDetail.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-list-detail-tasks.md`
- `docs/customer/README.md`
- `docs/reference/relations-map.md`
