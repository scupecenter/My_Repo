# feat(import): unlink and re-link a written name (DI-9, re-land)

Status (checked against main 2026-12-09): 22 of 22 points executed, 0 open.

## Done (verified 2026-12-09)

Spec note for PR #1666, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(import): unlink and re-link a written name (DI-9, re-land)
- Base branch: `main`
- Size: 8 files changed, 108 insertions(+), 72 deletions(-)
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
- en (3): unlink, relink, unlink_note
- ar (3): unlink, relink, unlink_note

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.masterImport.ts`
- `apps/web/src/pages/TemplateMapping.tsx`
Tests:
- `apps/web/src/pages/masterImport.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-di9-unlink.md`
