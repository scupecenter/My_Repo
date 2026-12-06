# FR-12 slice 2 batch 7: DLP versions, recycle bin and register links on the shared table

Spec note for PR #1366, extracted from the diff against its base branch (`feat/fr12-tablekit-6`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 7: DLP versions, recycle bin and register links on the shared table
- Base branch: `feat/fr12-tablekit-6`
- Size: 5 files changed, 88 insertions(+), 55 deletions(-)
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
- logs.c_site
- links.from
- links.field
- links.to
- links.state
- common.yes
- common.no
- links.empty
- rules.col_version
- rules.current
- rules.effective_from
- common.reason
- rules.versions
- rules.versions_empty

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Settings screens on the shared table, batch 7 (`apps/web/src/pages/settings/settingsTable7.test.tsx`)
- lists the DLP versions as table rows (`apps/web/src/pages/settings/settingsTable7.test.tsx`)
- lists the recycle bin as table rows (`apps/web/src/pages/settings/settingsTable7.test.tsx`)
- lists the register links as table rows (`apps/web/src/pages/settings/settingsTable7.test.tsx`)

## Files
Code:
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
Tests:
- `apps/web/src/pages/settings/settingsTable7.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr12-batch-7.md`
