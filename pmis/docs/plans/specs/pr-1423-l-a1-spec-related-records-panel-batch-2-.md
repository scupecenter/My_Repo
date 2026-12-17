# L-A1 spec: related-records panel batch 2 - remaining placements (spec only)

Spec note for PR #1423, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-A1 spec: related-records panel batch 2 - remaining placements (spec only)
- Base branch: `main`
- Size: 8 files changed, 144 insertions(+) (restacked on current main 2026-12-16; HANDOVER line appended)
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
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Related records panel, batch 2 placements (`apps/web/src/pages/relatedPlacements.test.tsx`)
- Approvals detail shows the panel for the task kind and hides it when nothing is linked (`apps/web/src/pages/relatedPlacements.test.tsx`)
- Library Archive rows get the Related button: nothing is read until it is opened, then the document panel lists the groups (`apps/web/src/pages/relatedPlacements.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/library/Archive.tsx`
Tests:
- `apps/web/src/pages/relatedPlacements.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-la1-related-batch2.md`
- `docs/plans/2026-12-04-pr-1423-l-a1-spec-related-records-panel-batch-2-.md`
- `docs/plans/specs/entity-related.md`
- `docs/plans/specs/pr-1423-l-a1-spec-related-records-panel-batch-2-.md`
