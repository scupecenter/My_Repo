# L-A1 batch 2: related panel on Library Archive rows and in the Approvals detail

Spec note for PR #1426, extracted from the diff against its base branch (`feat/la1-related-panel-spec`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-A1 batch 2: related panel on Library Archive rows and in the Approvals detail
- Base branch: `feat/la1-related-panel-spec`
- Size: 5 files changed, 73 insertions(+)
- Class: No runtime change beyond strings and docs.
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- L-A1: Library Archive row opens the related records dialog (${locale}) (`apps/web/e2e/la1-related.spec.ts`)
- L-A1: the Approvals detail shows the task's related records inline (${locale}) (`apps/web/e2e/la1-related.spec.ts`)
- L-A1 batch 2 placements (`apps/web/src/pages/la1Related.test.tsx`)
- Library > Archive rows gain the Related button, which reads only when opened (`apps/web/src/pages/la1Related.test.tsx`)
- the Approvals detail shows the related records of its task inline (`apps/web/src/pages/la1Related.test.tsx`)

## Files
Code:
- `HANDOVER.md`
Tests:
- `apps/web/e2e/la1-related.spec.ts`
- `apps/web/src/pages/la1Related.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-la1-related-panel.md`
