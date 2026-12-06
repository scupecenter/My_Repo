# Table batch 27: document library on StandardTable

Spec note for PR #1308, extracted from the diff against its base branch (`feat/table-batch-26`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 27: document library on StandardTable
- Base branch: `feat/table-batch-26`
- Size: 6 files changed, 68 insertions(+), 30 deletions(-)
- Class: Behavior-changing: touches apps/web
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
- docs.lib.code
- docs.lib.name
- docs.lib.kind
- docs.lib.placements
- docs.lib.rules
- docs.conditional
- drawer.mandatory
- docs.lib.optional
- docs.lib.state
- docs.lib.unpublished
- docs.lib.draft
- docs.lib.to_review
- docs.lib.inactive
- hint.docs_edit
- common.edit
- hint.docs_publish
- hint.docs_publish_off
- docs.lib.publish
- hint.docs_versions
- docs.lib.versions
- docs.lib.empty

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 27 uses StandardTable (`apps/web/src/pages/tableBatch27.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
Tests:
- `apps/web/src/pages/tableBatch27.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-27.md`
