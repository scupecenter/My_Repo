# DS-4 stage 4: Tabs primitive and nine tab strips migrated

Spec note for PR #2196, written from the diff of its own commits (not already on main or on its base branch `feat/ds4-menus-batch`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DS-4 stage 4: Tabs primitive and nine tab strips migrated
- Head branch: `feat/ds4-stage4-tabs`; base branch: `feat/ds4-menus-batch`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 4
  - 546d562c96 DS-4 stage 4: the Tabs primitive and nine tab strips moved onto it
  - 1e0d034eec i18n: drop the earlier duplicate JSON key entries (the last one already wins at runtime, no text changes)
  - d67f4b2951 fix the main merge: resolve the AlertRules, ExportSchedules and Shell hunks by hand (both sides kept)
  - e418334c14 fix(web): drop the pre-Tabs tablist duplicate; route review tab in the Tabs content line

## Files
API:
- none

Web:
- `apps/web/src/components/SitePhaseTabs.tsx`
- `apps/web/src/components/ui/Tabs.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Companies.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/studio/StudioLists.tsx`

Database:
- none

Tests:
- `apps/web/src/components/ui/tabs.test.tsx`

Docs:
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-03-ds4-tabs.md`

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
