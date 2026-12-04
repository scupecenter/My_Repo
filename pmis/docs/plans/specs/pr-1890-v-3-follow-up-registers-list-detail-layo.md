# V-3 follow-up (registers): list-detail layout in the register View menu (stacks on the V-3 documents PR)

Spec note for PR #1890, extracted from the diff against its base branch (`feat/v3-documents-list-detail`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: V-3 follow-up (registers): list-detail layout in the register View menu (stacks on the V-3 documents PR)
- Base branch: `feat/v3-documents-list-detail`
- Size: 12 files changed, 122 insertions(+), 13 deletions(-)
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
- en (3): timeline_hint, list_detail, list_detail_hint
- ar (3): timeline_hint, list_detail, list_detail_hint

## Tests added
- RegisterListDetail (V-3 registers) (`apps/web/src/components/RegisterListDetail.test.tsx`)
- lists the records by their recordName and opens the drawer body of the chosen one (`apps/web/src/components/RegisterListDetail.test.tsx`)
- shows an error state when the record fails to load (`apps/web/src/components/RegisterListDetail.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterListDetail.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/components/RegisterListDetail.test.tsx`
- `apps/web/src/pages/registerCalendar.test.tsx`
- `apps/web/src/pages/registerChart.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-v3-registers.md`
