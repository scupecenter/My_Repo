# V-3 follow-up (documents): list-detail split view on the site Documents tab (stacks on the V-3 tasks PR)

Spec note for PR #1888, extracted from the diff against its base branch (`feat/v3-tasks-list-detail`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: V-3 follow-up (documents): list-detail split view on the site Documents tab (stacks on the V-3 tasks PR)
- Base branch: `feat/v3-tasks-list-detail`
- Size: 8 files changed, 108 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- en (1): toggle_detail
- ar (1): toggle_detail

## Tests added
- DocumentsListDetail (V-3 documents) (`apps/web/src/components/DocumentsListDetail.test.tsx`)
- lists the rows and opens the chosen file pane with its details and download (`apps/web/src/components/DocumentsListDetail.test.tsx`)
- marks a superseded version like the table does (`apps/web/src/components/DocumentsListDetail.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/DocumentsListDetail.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/components/DocumentsListDetail.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-v3-documents.md`
