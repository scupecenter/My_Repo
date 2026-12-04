# Import refusal for a changed header names the columns and offers the template download (G3)

Spec note for PR #1922, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Import refusal for a changed header names the columns and offers the template download (G3)
- Base branch: `main`
- Size: 8 files changed, 26 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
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
- none

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/templates/import.service.ts`
- `apps/web/src/components/TemplateUploadDialog.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/templates-import.test.ts`
- `apps/web/src/pages/templatesStreams.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-import-refusal-names-columns.md`
